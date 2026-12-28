<p align="center">
  <a href="https://aijacob.github.io/spillcheck/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
      <img src="assets/logo.svg" width="300" alt="spillcheck">
    </picture>
  </a>
</p>

<h3 align="center">See what your file says behind your back, before you send it.</h3>

<p align="center">
  <a href="https://github.com/aijacob/spillcheck/actions/workflows/ci.yml"><img src="https://github.com/aijacob/spillcheck/actions/workflows/ci.yml/badge.svg?branch=main" alt="Test status"></a>
  <a href="https://github.com/aijacob/spillcheck/releases/latest"><img src="https://img.shields.io/github/v/release/aijacob/spillcheck?color=17202b" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-17202b" alt="Apache 2.0 licence"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/runtime_dependencies-0-17202b" alt="No runtime dependencies"></a>
</p>

<p align="center">
  <a href="https://aijacob.github.io/spillcheck/"><b>Open the web app</b></a> &nbsp;|&nbsp;
  <a href="#what-it-finds">What it finds</a> &nbsp;|&nbsp;
  <a href="#command-line">Command line</a> &nbsp;|&nbsp;
  <a href="#github-action">GitHub Action</a> &nbsp;|&nbsp;
  <a href="#agent-skill">Agent skill</a> &nbsp;|&nbsp;
  <a href="#questions">Questions</a>
</p>

![A client quote is checked. spillcheck reveals a private comment, a hidden sheet with margins and a hidden cost column, then saves a clean copy.](assets/demo.gif)

Spellcheck catches typos. Spillcheck catches the salary under the black box, the sheet called "Margins (internal)", the comment that says "do not go below 78k", and the street where the photo was taken.

Give it a Word, Excel, PowerPoint or PDF file, a photo, a video or a zip. It shows you the hidden content in plain words. Then it makes a clean copy and checks that copy again.

## Try it

**In your browser:** [aijacob.github.io/spillcheck](https://aijacob.github.io/spillcheck/). There are four sample files if you don't have one ready. Nothing is uploaded: the page is one HTML file whose own security policy blocks every network request. Save it and it works without internet.

**In a terminal:**

```bash
npx spillcheck contract.docx
```

## Why this exists

In 2023 the Police Service of Northern Ireland answered a public records request with a spreadsheet. Someone had deleted the visible tabs, but one hidden tab was left, with the details of all 9,483 officers and staff. [The fine was £750,000](https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/2024/10/what-price-privacy-poor-psni-procedures-culminate-in-750k-fine).

It took one hidden sheet. Your quote, CV or contract can carry the same kind of thing.

## What it finds

| File | Hidden content |
| --- | --- |
| Word | Tracked changes and who made them, comments, hidden text, white text, whole workbooks behind charts, the cut-off part of cropped pictures, template and folder paths, editing time |
| Excel | Hidden sheets (even the ones Excel does not list), hidden and filtered rows and columns, cells made to look empty, the full data behind pivot tables, values copied from other workbooks, deleted text left in the file, database connections, printer and network names |
| PowerPoint | Speaker notes, hidden slides, objects switched off or parked outside the slide, comments, workbooks behind charts |
| PDF | Text under black boxes, redactions marked but never applied, text in the same colour as its background, cropped-off areas, hidden layers, earlier versions still inside the file, comments, attachments |
| Photos | Exact location, camera serial number, the video inside motion photos, the preview from before you cropped, leftovers of an old screenshot, AI prompts (JPEG, PNG, WebP, HEIC, SVG) |
| Videos | Location, date, phone model, movement tracks (MP4, MOV) |
| Zip | All of the above for every file inside, plus keys, passwords, `.git` history and system leftovers |

![The report for a Word proposal. Deleted wording and a private comment are highlighted in yellow, each with a tick box to remove it.](assets/proposal.png)

## Command line

Needs Node 20.12 or newer. There is nothing else to install.

```bash
npx spillcheck contract.docx          # check one file
npx spillcheck ./outbox --clean       # check a folder and write clean copies
```

| Option | What it does |
| --- | --- |
| `--clean` | Write a clean copy next to each original. Originals are never changed |
| `--out <folder>` | Put clean copies somewhere else |
| `--keep comments,author` | Leave some findings in the clean copy. `--list` shows all ids |
| `--fail-on trace` | Be stricter. Levels are `spill`, `trace`, `note` and `never` |
| `--hush` | Do not print the recovered text, for logs that other people can read |
| `--json` | Output for scripts |

It exits with 0 when nothing is hidden, 1 when something is, and 2 when a file could not be checked.

<details>
<summary>Use it from JavaScript</summary>

```bash
npm install spillcheck
```

```js
import { readFile, writeFile } from 'node:fs/promises';
import { scan, clean } from 'spillcheck';

const file = await readFile('contract.docx');
const report = scan(file);                       // { status, type, findings, warnings }

if (report.status === 'spilling') {
  const { bytes, after } = await clean(file, { keep: ['author'] });
  await writeFile('contract-clean.docx', bytes); // `after` is the check of the clean copy
}
```

</details>

## GitHub Action

Stops a pull request that adds a leaky document. The recovered text stays out of the log unless you ask for it.

```yaml
- uses: actions/checkout@v7
- uses: aijacob/spillcheck@v1.0.3
  with:
    path: docs public
```

Or run it before every commit with [pre-commit](https://pre-commit.com):

```yaml
- repo: https://github.com/aijacob/spillcheck
  rev: v1.0.3
  hooks:
    - id: spillcheck
```

## Agent skill

Coding agents attach and publish files too. This teaches them to check first, and never to call an unreadable file safe.

```bash
npx skills add aijacob/spillcheck
```

## How cleaning works

- PDF files are written again from scratch. Hidden letters are cut out of the drawing instructions, so there is nothing left to select under a box. The gap they leave is merged into one, so the width of single letters is not given away. Earlier versions are not copied over.
- In Excel, hidden sheets and cells are deleted. Formulas that used them become fixed values, and all other formulas keep working.
- In Word, tracked changes are accepted the way Word does it, including deleted paragraph marks and table rows.
- In photos and videos, only the metadata is touched. Nothing is compressed again, and photos keep the right way up.

If a clean copy cannot be verified, it is thrown away and you are told.

## Questions

<details>
<summary><b>Isn't Document Inspector enough?</b></summary>

If you are in Office on a computer, use it, it is good. It checks the Office file you have open. It does not cover PDFs or photos, and [Microsoft notes](https://support.microsoft.com/en-us/office/collab-files/remove-hidden-data-and-personal-information-by-inspecting-documents-presentations-or-workbooks) that Word's hidden text check cannot see text hidden in other ways, such as white text on a white page. Spillcheck shows you the hidden words themselves, so you can judge how bad it is.

</details>

<details>
<summary><b>How is it different from a metadata remover?</b></summary>

Metadata says who made a file and when. Spillcheck handles that too, but it looks for hidden content first, such as a whole sheet or a deleted sentence. If you only need to strip photo metadata in bulk, [ExifCleaner](https://github.com/szTheory/exifcleaner) is a good desktop app. For OpenDocument files and music, try [mat2](https://github.com/jvoisin/mat2).

</details>

<details>
<summary><b>How do I check whether a PDF redaction really worked?</b></summary>

Drop the PDF on the [web app](https://aijacob.github.io/spillcheck/). If there is still text under a box, you will see it. For boxes drawn over a scan, it looks at the picture below the box and tells you whether something is still there.

</details>

<details>
<summary><b>Will the clean copy look different?</b></summary>

Comments and tracked changes are gone, and Word files show the final wording. The rest should look the same. That was measured on more than a thousand public files, see below.

</details>

<details>
<summary><b>Does it remove AI labels?</b></summary>

No. Content Credentials and AI labels stay in place on purpose. This is a privacy tool, not a way to hide where a picture came from.

</details>

## How it was tested

60 tests run on every push, on Linux and Windows, and by hand on a Mac. A browser test clicks through the page with real files. The engine was also run over public collections of real and deliberately broken files:

| Collection | Files | Result |
| --- | --- | --- |
| [pdf.js test files](https://github.com/mozilla/pdf.js) | 1,133 PDFs | No crashes. 1,101 cleaned. 1,072 of those first pages are identical pixel for pixel; 14 cannot be drawn even before cleaning, one draws differently every time, and 14 lost a comment or attachment icon, cropped-off text or covered words, as intended |
| [Free Law Project x-ray](https://github.com/freelawproject/x-ray) | 27 court PDFs | Finds every bad redaction in the set |
| [Apache POI test files](https://github.com/apache/poi) | 626 Office files | No crashes. 557 cleaned, and the copies open in python-docx, openpyxl and python-pptx unless the original was broken on purpose. The rest are types it refuses, or damaged |
| [exif-samples](https://github.com/ianare/exif-samples) | 101 photos | Pixels identical after cleaning, apart from one file that was already corrupted |

Clean Office copies were also compared with the originals in LibreOffice. They have not been compared in Microsoft Office itself yet. If something looks off there, please [open an issue](https://github.com/aijacob/spillcheck/issues).

One thing the PDF run turned up: files made with the TCPDF library often carry an invisible line saying "Powered by TCPDF".

## What it cannot do

- It finds hidden content. It does not judge what is written in plain sight, so read your file too.
- It cannot open password protected files, OpenDocument files, or old `.doc`, `.xls` and `.ppt` files. It says so instead of calling them clean.
- Boxes drawn over fax, JBIG2 or JPEG 2000 scans are flagged, but it cannot tell what is below them.
- It cannot tell what a photo shows.
- Cleaning removes a digital signature. Clean first, then sign.
- For court filings or medical records, have a second person check the clean copy.

## Contributing

```bash
npm install
npm test
npm run build    # writes docs/index.html, the whole web app in one file
```

Found a file that slips through? That is the most useful bug report there is. Please don't attach real private documents, issues are public. [SECURITY.md](SECURITY.md) explains how to report one.

If spillcheck saved you from sending something, a star helps other people find it.

## Licence

[Apache 2.0](LICENSE). Made by [Athul Iyju Jacob](https://athuliyjujacob.com). The fonts are Schibsted Grotesk and Source Serif 4, both under the SIL Open Font License.

**Using spillcheck in your own project?** If you share it or something built on it, keep the [NOTICE](https://github.com/aijacob/spillcheck/blob/main/NOTICE) file with it, as the licence asks. A visible credit is optional and always welcome:

```md
[![Made with spillcheck](https://img.shields.io/badge/made_with-spillcheck-17202b)](https://github.com/aijacob/spillcheck)
```
