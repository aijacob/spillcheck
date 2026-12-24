import test from 'node:test';
import assert from 'node:assert/strict';
import { scan, clean } from '../src/index.js';
import { references } from '../src/office-clean.js';
import { docx, xlsx, pack, part, rels, ids, texts, everything } from './helpers.js';

const cell = (ref, v, extra = '') => `<c r="${ref}"${extra}>${v}</c>`, n = (v) => `<v>${v}</v>`;
const lacks = (bytes, ...w) => { const all = everything(bytes); for (const s of w) assert.ok(!all.includes(s), `${s} survived`); };

test('Excel: very hidden sheets are found and deleted, formulas keep their result', async () => {
  const b = await xlsx([
    { name: 'Quote', xml: `<sheetData><row r="1">${cell('A1', '<f>Costs!A1*2</f><v>84</v>')}${cell('B1', '<f>A1+1</f><v>85</v>')}</row></sheetData>` },
    { name: 'Costs', state: 'veryHidden', xml: `<sheetData><row r="1">${cell('A1', n(42))}${cell('B1', n(0), ' t="s"')}</row></sheetData>` },
  ], { strings: ['Supplier Zeta'], workbook: '<definedNames><definedName name="cost">Costs!$A$1</definedName><definedName name="ok">Quote!$A$1</definedName></definedNames>' });
  const r = scan(b);
  assert.match(r.findings[0].evidence[0].where, /not listed under Unhide/);
  const c = await clean(b), s = part(c.bytes, 'xl/worksheets/sheet1.xml');
  assert.equal(c.after.status, 'clean');
  assert.ok(s.includes('<v>84</v>') && !s.includes('Costs'), 'formula frozen to its value');
  assert.ok(s.includes('<f>A1+1</f>'), 'unrelated formula untouched');
  assert.ok(part(c.bytes, 'xl/workbook.xml').includes('name="ok"'));
  lacks(c.bytes, 'Supplier Zeta', 'Costs');
});
test('Excel: hidden rows and columns are emptied, visible ones stay', async () => {
  const b = await xlsx([{ name: 'S', xml: `<cols><col min="3" max="3" hidden="1"/></cols><sheetData><row r="1">${cell('A1', n(1))}${cell('C1', n(777001))}</row><row r="2" hidden="1">${cell('A2', n(777002))}</row><row r="3">${cell('A3', '<f>SUM(A1:A2)</f><v>777003</v>')}</row></sheetData>` }]);
  assert.deepEqual(ids(scan(b)), ['hidden-cells']);
  const s = part((await clean(b)).bytes, 'xl/worksheets/sheet1.xml');
  assert.ok(!s.includes('777001') && !s.includes('777002'));
  assert.ok(s.includes('<v>1</v>') && s.includes('<v>777003</v>') && !s.includes('SUM('));
});
test('Excel: rows without cell references are understood', async () => {
  const b = await xlsx([{ name: 'S', xml: '<sheetData><row><c><v>5</v></c></row><row hidden="1"><c><v>777</v></c></row></sheetData>' }]);
  assert.deepEqual(ids(scan(b)), ['hidden-cells']);
  assert.equal((await clean(b)).after.status, 'clean');
});
test('Excel: text left in the string table', async () => {
  const b = await xlsx([{ name: 'S', xml: `<sheetData><row r="1">${cell('A1', n(1), ' t="s"')}</row></sheetData>` }], { strings: ['Old client Omega', 'Hello'] });
  assert.deepEqual(texts(scan(b), 'leftover-strings'), ['Old client Omega']);
  const c = await clean(b);
  lacks(c.bytes, 'Omega');
  assert.ok(everything(c.bytes).includes('Hello'));
});
test('Excel: pivot rows from a missing source', async () => {
  const b = await xlsx([{ name: 'Pivot', xml: '<sheetData/>', rels: [['p', 'pivotTable', '../pivotTables/pivotTable1.xml']] }], {
    workbook: '<pivotCaches><pivotCache cacheId="1" r:id="pc"/></pivotCaches>', book: [['pc', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml']],
    parts: {
      'xl/pivotTables/pivotTable1.xml': '<pivotTableDefinition><pivotFields count="2"><pivotField axis="axisRow"/><pivotField/></pivotFields></pivotTableDefinition>',
      'xl/pivotTables/_rels/pivotTable1.xml.rels': rels([['r', 'pivotCacheDefinition', '../pivotCache/pivotCacheDefinition1.xml']]),
      'xl/pivotCache/pivotCacheDefinition1.xml': '<pivotCacheDefinition r:id="r" recordCount="2"><cacheSource type="worksheet"><worksheetSource ref="A1:B3" sheet="Raw"/></cacheSource><cacheFields><cacheField name="Team"><sharedItems><s v="Design"/></sharedItems></cacheField><cacheField name="Employee"><sharedItems><s v="Nadia Kern"/></sharedItems></cacheField></cacheFields></pivotCacheDefinition>',
      'xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels': rels([['r', 'pivotCacheRecords', 'pivotCacheRecords1.xml']]),
      'xl/pivotCache/pivotCacheRecords1.xml': '<pivotCacheRecords><r><x v="0"/><n v="99123"/></r><r><x v="0"/><n v="88123"/></r></pivotCacheRecords>',
    },
  });
  assert.match(texts(scan(b), 'pivot-data')[0], /2 rows with Team, Employee/);
  const c = await clean(b);
  lacks(c.bytes, '99123', 'Nadia Kern');
  assert.ok(everything(c.bytes).includes('Design'), 'values the table shows are kept');
});
test('Excel: links to other workbooks lose their path and copied cells', async () => {
  const b = await xlsx([{ name: 'S', xml: `<sheetData><row r="1">${cell('A1', '<f>[1]Pay!A1</f><v>12</v>')}</row></sheetData>` }], {
    workbook: '<externalReferences><externalReference r:id="x"/></externalReferences>', book: [['x', 'externalLink', 'externalLinks/externalLink1.xml']],
    parts: { 'xl/externalLinks/externalLink1.xml': '<externalLink><externalBook r:id="r"><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1"><v>55667</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>', 'xl/externalLinks/_rels/externalLink1.xml.rels': rels([['r', 'externalLinkPath', 'file:///C:\\Users\\jo\\Payroll.xlsx', true]]) },
  });
  assert.deepEqual(ids(scan(b)), ['linked-workbook']);
  const c = await clean(b);
  lacks(c.bytes, '55667', 'Payroll', '[1]');
  assert.ok(part(c.bytes, 'xl/worksheets/sheet1.xml').includes('<v>12</v>'));
});
test('formula references are parsed', () => {
  const r = (f) => references(f, 'Home').map((x) => `${x.sheet}!${x.c1},${x.r1}:${x.c2},${x.r2}`);
  assert.deepEqual(r("SUM('My Sheet'!$B$2:C9,A1)"), ['My Sheet!2,2:3,9', 'Home!1,1:1,1']);
  assert.deepEqual(r('Data!A:A'), ['Data!1,1:1,1048576']);
  assert.deepEqual(r('"Fake!A1"&B2'), ['Home!2,2:2,2']);
});

const p = (inner, pr = '') => `<w:p>${pr}${inner}</w:p>`, run = (t, pr = '') => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t>${t}</w:t></w:r>`;
const del = (t) => `<w:del w:id="1" w:author="Ann"><w:r><w:delText>${t}</w:delText></w:r></w:del>`;
test('Word: a deleted paragraph mark joins the lines, as Word does', async () => {
  const b = await docx(p(run('One '), '<w:pPr><w:rPr><w:del w:id="2" w:author="Ann"/></w:rPr></w:pPr>') + p(del('gone') + run('two')) + p(run('three')));
  const d = part((await clean(b)).bytes, 'word/document.xml');
  assert.equal((d.match(/<w:p>/g) ?? []).length, 2);
  assert.match(d, /One [\s\S]*two[\s\S]*<\/w:p><w:p>/);
  assert.ok(!d.includes('gone') && !d.includes('Ann'));
});
test('Word: deleted table rows disappear, inserted ones stay', async () => {
  const row = (t, mark) => `<w:tr><w:trPr><w:${mark} w:id="3" w:author="Ann"/></w:trPr><w:tc>${p(run(t))}</w:tc></w:tr>`;
  const d = part((await clean(await docx(`<w:tbl>${row('old', 'del')}${row('new', 'ins')}</w:tbl>${p(del('x'))}`))).bytes, 'word/document.xml');
  assert.ok(!d.includes('old') && d.includes('new') && !d.includes('Ann'));
});
test('Word: vanish switched off is not hidden text', async () => assert.equal(scan(await docx(p(run('Normal', '<w:vanish w:val="0"/>')))).status, 'clean'));
test('Word: white text in a shaded table is a heading, on the page it is hidden', async () => {
  const w = run('White', '<w:color w:val="FFFFFF"/>');
  assert.equal(scan(await docx(`<w:tbl><w:tr><w:tc>${p(w)}</w:tc></w:tr></w:tbl>${p(run('a'))}`)).status, 'clean');
  assert.deepEqual(ids(scan(await docx(p(w)))), ['invisible-text']);
});

test('PowerPoint: notes, hidden slides and links to them', async () => {
  const sld = (t, show = '', extra = '') => `<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r"${show}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="T">${extra}</p:cNvPr></p:nvSpPr><p:spPr/><p:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const b = await pack({
    '[Content_Types].xml': '<Types/>', '_rels/.rels': rels([['r', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="256" r:id="a"/><p:sldId id="257" r:id="b"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels': rels([['a', 'slide', 'slides/slide1.xml'], ['b', 'slide', 'slides/slide2.xml']]),
    'ppt/slides/slide1.xml': sld('Welcome', '', '<a:hlinkClick r:id="j"/>'), 'ppt/slides/slide2.xml': sld('Plan B pricing', ' show="0"'),
    'ppt/slides/_rels/slide1.xml.rels': rels([['j', 'slide', 'slide2.xml'], ['n', 'notesSlide', '../notesSlides/notesSlide1.xml']]),
    'ppt/notesSlides/notesSlide1.xml': '<p:notes xmlns:p="p" xmlns:a="a"><p:sp><p:nvPr><p:ph type="body"/></p:nvPr><p:txBody><a:p><a:r><a:t>Do not mention layoffs</a:t></a:r></a:p></p:txBody></p:sp></p:notes>',
  });
  assert.deepEqual(ids(scan(b)), ['speaker-notes', 'hidden-slides']);
  const c = await clean(b);
  assert.equal(c.after.status, 'clean');
  lacks(c.bytes, 'layoffs', 'Plan B', 'hlinkClick');
  assert.ok(everything(c.bytes).includes('Welcome'));
});
test('unusual part names and letter case do not hide anything', async () => {
  const body = `<w:document><w:body>${p(del('Shh'))}</w:body></w:document>`;
  for (const [link, name] of [['word/document.xml', 'word/Document.XML'], ['word/main-text.xml', 'word/main-text.xml'], ['/word/x.xml', 'word/x.xml']]) {
    const b = await pack({ '[Content_Types].xml': '<Types/>', '_rels/.rels': rels([['r', 'officeDocument', link]]), [name]: body });
    assert.deepEqual(ids(scan(b)), ['tracked-changes'], name);
    lacks((await clean(b)).bytes, 'Shh');
  }
});
