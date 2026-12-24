"""Builds the four demo files. Everything in them is invented."""
import io, os, re, zipfile, datetime, random
from docx import Document
from docx.shared import Pt, RGBColor
from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
from PIL import Image, ImageDraw, ImageFilter
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

OUT = os.path.join(os.path.dirname(__file__), '..', 'samples')

def pdf():
    path = os.path.join(OUT, 'offer-letter-redacted.pdf')
    c = canvas.Canvas(path, pagesize=A4)
    c.setAuthor('Maya Lindqvist'); c.setTitle('Offer letter FINAL v7 (do not forward)'); c.setCreator('Old Port Solutions HR')
    W, H = A4
    c.setFont('Helvetica-Bold', 18); c.drawString(64, H - 84, 'Old Port Solutions')
    c.setFont('Helvetica', 10); c.setFillGray(.35); c.drawString(64, H - 100, 'Offer of employment'); c.setFillGray(0)
    y = H - 150
    def row(parts, gap=24):
        nonlocal y
        x = 64
        for t, hide in parts:
            c.setFont('Helvetica', 12); c.drawString(x, y, t); w = c.stringWidth(t, 'Helvetica', 12)
            if hide: boxes.append((x - 2, y - 4, w + 4, 16))
            x += w
        y -= gap
    boxes = []
    row([('Dear ', 0), ('Tomas Reyes', 1), (',', 0)], 34)
    row([('We are pleased to offer you the role of Senior Designer, starting on 4 January 2027.', 0)])
    row([('Your yearly salary will be ', 0), ('AED 312,000', 1), (', paid monthly.', 0)])
    row([('This matches the package of ', 0), ('Dana Whitfield', 1), (' in the same team.', 0)])
    row([('Please do not discuss this offer with colleagues.', 0)], 34)
    row([('Reason for the opening: ', 0), ('previous designer let go after the audit', 1), ('.', 0)], 34)
    row([('Kind regards,', 0)]); row([('Maya Lindqvist', 0)])
    c.setFillGray(0)
    for b in boxes: c.rect(*b, stroke=0, fill=1)
    c.showPage(); c.save()

def xlsx():
    wb = Workbook(); ws = wb.active; ws.title = 'Quote'
    ws['A1'] = 'Quote for Harbour Cafe'; ws['A1'].font = Font(bold=True, size=16)
    head = ['Item', 'Days', 'Price per day (AED)', 'Our cost per day (AED)', 'Total (AED)']
    items = [('Brand identity', 8, 2400, 950), ('Website design', 12, 2200, 800), ('Website build', 15, 2000, 640), ('Launch campaign', 6, 2600, 1100)]
    for i, h in enumerate(head, 1):
        x = ws.cell(3, i, h); x.font = Font(bold=True, color='FFFFFFFF'); x.fill = PatternFill('solid', fgColor='FF1B2430'); x.alignment = Alignment(wrap_text=True)
    for r, (n, d, p, k) in enumerate(items, 4):
        ws.cell(r, 1, n); ws.cell(r, 2, d); ws.cell(r, 3, p); ws.cell(r, 4, k); ws.cell(r, 5, f'=B{r}*C{r}')
    ws.cell(8, 1, 'Total').font = Font(bold=True); ws.cell(8, 5, '=SUM(E4:E7)')
    for i, w in enumerate([24, 8, 20, 22, 16], 1): ws.column_dimensions[get_column_letter(i)].width = w
    ws.column_dimensions['D'].hidden = True
    ws['E8'].comment = Comment('They will pay up to 90k. Do not go below 78k.', 'Maya Lindqvist')
    m = wb.create_sheet('Margins (internal)'); m.append(['Item', 'Margin']); [m.append([n, f'{round((p - k) / p * 100)}% margin']) for n, d, p, k in items]
    m.append(['Lowest price we accept', 78000]); m.sheet_state = 'hidden'
    wb.properties.creator = 'Maya Lindqvist'; wb.properties.lastModifiedBy = 'Tomas Reyes'; wb.properties.title = 'Copy of Quote - Bluewater Hotel'
    wb.properties.created = wb.properties.modified = datetime.datetime(2026, 12, 14, 9, 30)
    b = io.BytesIO(); wb.save(b)
    # openpyxl writes no cached results, so add what Excel would have stored
    z = zipfile.ZipFile(b); out = zipfile.ZipFile(os.path.join(OUT, 'quote-harbour-cafe.xlsx'), 'w', zipfile.ZIP_DEFLATED)
    vals = {f'E{r}': d * p for r, (n, d, p, k) in enumerate(items, 4)}; vals['E8'] = sum(vals.values())
    for i in z.infolist():
        d = z.read(i)
        if i.filename == 'xl/worksheets/sheet1.xml':
            t = d.decode()
            for ref, v in vals.items(): t = re.sub(rf'(<c r="{ref}"[^>]*><f>[^<]*</f>)<v ?/?>(</v>)?', rf'\g<1><v>{v}</v>', t)
            d = t.encode()
        out.writestr(zipfile.ZipInfo(i.filename, (2026, 12, 14, 9, 30, 0)), d, zipfile.ZIP_DEFLATED)
    out.close()

def docx():
    d = Document(); st = d.styles['Normal']; st.font.name = 'Calibri'; st.font.size = Pt(11)
    d.add_heading('Proposal for Harbour Cafe', 1)
    d.add_paragraph('Prepared by Old Port Solutions')
    d.add_heading('Timeline', 2); d.add_paragraph('@@TIME@@')
    d.add_heading('Price', 2); d.add_paragraph('@@PRICE@@')
    d.add_heading('About the team', 2); d.add_paragraph('@@TEAM@@')
    p = d.core_properties; p.author = 'Maya Lindqvist'; p.last_modified_by = 'Tomas Reyes'; p.title = 'Proposal - Bluewater Hotel (copy)'; p.comments = ''; p.revision = 41
    p.created = datetime.datetime(2026, 11, 2, 8, 5); p.modified = datetime.datetime(2026, 12, 16, 17, 42)
    b = io.BytesIO(); d.save(b); z = zipfile.ZipFile(b); parts = {i.filename: z.read(i) for i in z.infolist()}
    t = parts['word/document.xml'].decode(); W = 'w:author="Tomas Reyes" w:date="2026-12-16T17:20:00Z"'
    run = lambda s, pr='': f'<w:r>{f"<w:rPr>{pr}</w:rPr>" if pr else ""}<w:t xml:space="preserve">{s}</w:t></w:r>'
    dele = lambda s, i: f'<w:del w:id="{i}" {W}><w:r><w:delText xml:space="preserve">{s}</w:delText></w:r></w:del>'
    ins = lambda s, i: f'<w:ins w:id="{i}" {W}>{run(s)}</w:ins>'
    body = {
        '@@TIME@@': run('We will deliver the full project in ') + '<w:commentRangeStart w:id="0"/>' + dele('five weeks', 90) + ins('nine weeks', 91) + '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>' + run(' from the start date.'),
        '@@PRICE@@': run('The total price is ') + dele('AED 74,000, which already includes our usual 40% buffer', 92) + ins('AED 91,200', 93) + run('.'),
        '@@TEAM@@': run('Your project is led by our senior team.') + run(' Note to self: Sam leaves in March, find a replacement before kickoff.', '<w:vanish/>'),
    }
    for k, v in body.items(): t = re.sub(rf'<w:r>(<w:rPr>.*?</w:rPr>)?<w:t>{k}</w:t></w:r>', lambda _: v, t)
    parts['word/document.xml'] = t.encode()
    parts['word/comments.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="Maya Lindqvist" w:date="2026-12-16T17:31:00Z" w:initials="ML"><w:p><w:r><w:t>Five is enough, but say nine so we look fast.</w:t></w:r></w:p></w:comment></w:comments>'.encode()
    parts['[Content_Types].xml'] = parts['[Content_Types].xml'].replace(b'</Types>', b'<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>')
    parts['word/_rels/document.xml.rels'] = parts['word/_rels/document.xml.rels'].replace(b'</Relationships>', b'<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>')
    s = parts['word/settings.xml'].decode()
    s = re.sub(r'(<w:settings[^>]*>)', r'\1<w:attachedTemplate r:id="rId1"/>', s, count=1)
    if 'xmlns:r=' not in s.split('>', 2)[1]: s = s.replace('<w:settings ', '<w:settings xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ', 1)
    parts['word/settings.xml'] = s.encode()
    parts['word/_rels/settings.xml.rels'] = b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="file:///C:\\Users\\maya.lindqvist\\Clients\\Bluewater%20Hotel\\proposal.dotx" TargetMode="External"/></Relationships>'
    parts['docProps/app.xml'] = parts['docProps/app.xml'].decode().replace('<TotalTime>0</TotalTime>', '<TotalTime>1130</TotalTime>').replace('<Company></Company>', '<Company>Old Port Solutions</Company>').encode()
    parts.pop('docProps/thumbnail.jpeg', None)
    parts['_rels/.rels'] = re.sub(rb'<Relationship [^>]*thumbnail[^>]*/>', b'', parts['_rels/.rels'])
    with zipfile.ZipFile(os.path.join(OUT, 'proposal-harbour-cafe.docx'), 'w', zipfile.ZIP_DEFLATED) as o:
        for n, v in parts.items(): o.writestr(zipfile.ZipInfo(n, (2026, 12, 16, 17, 42, 0)), v, zipfile.ZIP_DEFLATED)

def jpg():
    random.seed(4); W, H = 1200, 800; im = Image.new('RGB', (W, H)); d = ImageDraw.Draw(im)
    for y in range(H):
        k = y / H; d.line([(0, y), (W, y)], fill=(int(94 + 150 * k), int(136 + 70 * k), int(178 - 20 * k)))
    d.ellipse([820, 330, 920, 430], fill=(255, 236, 190))
    for base, col, n in ((560, (120, 132, 158), 26), (640, (74, 86, 116), 20), (730, (34, 42, 64), 15)):
        x = -20
        while x < W:
            w = random.randint(int(W / n * .7), int(W / n * 1.5)); h = random.randint(50, 230); d.rectangle([x, base - h, x + w, H], fill=col); x += w + random.randint(0, 8)
    im = im.filter(ImageFilter.GaussianBlur(.8)); ex = Image.Exif()
    ex[0x010F] = 'Google'; ex[0x0110] = 'Pixel 9 Pro'; ex[0x0131] = 'HDR+ 1.0'; ex[0x013B] = 'Maya Lindqvist'
    ex.get_ifd(0x8769)[0x9003] = '2026:12:12 19:04:51'
    ex.get_ifd(0x8825).update({1: 'N', 2: (48.0, 51.0, 30.13), 3: 'E', 4: (2.0, 17.0, 40.13)})
    im.save(os.path.join(OUT, 'balcony-view.jpg'), quality=82, exif=ex)

os.makedirs(OUT, exist_ok=True); pdf(); xlsx(); docx(); jpg()
print({f: os.path.getsize(os.path.join(OUT, f)) for f in sorted(os.listdir(OUT))})
