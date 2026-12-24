<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" width="280" alt="spillcheck">
  </picture>
</p>

<p align="center"><b>See what your file is secretly giving away before you send it.</b></p>

<p align="center">
  <a href="https://aijacob.github.io/spillcheck/"><b>Try it in your browser</b></a> &nbsp;|&nbsp;
  <a href="#command-line">Command line</a> &nbsp;|&nbsp;
  <a href="#github-action">GitHub Action</a> &nbsp;|&nbsp;
  <a href="#agent-skill">Agent skill</a>
</p>

![A client quote is dropped on spillcheck. It reveals a comment, a hidden sheet with margins and a hidden cost column, then saves a clean copy.](assets/demo.gif)

Spellcheck catches typos. Spillcheck catches the salary under the black box, the sheet called "Margins (internal)", the comment that says "do not go below 78k", and the street where the photo was taken.

Drop in a Word, Excel, PowerPoint or PDF file, a photo, a video or a zip. It shows you the hidden content in plain words, then makes a clean copy and checks that copy again.

**Nothing is uploaded.** The page is one HTML file with every network connection blocked by its own security policy. Save it, switch off your internet, and it still works.

## Why this exists

In 2023 the Police Service of Northern Ireland answered a public records request with a spreadsheet. Someone had deleted the visible tabs. One hidden tab was left, with the details of all 9,483 officers and staff. [The fine was £750,000](https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/2024/10/what-price-privacy-poor-psni-procedures-culminate-in-750k-fine).

It took one hidden sheet. Your quote, CV or contract can carry the same kind of thing.

## What it finds

| File | Hidden content |
| --- | --- |
| Word | Tracked changes and their authors, comments, hidden text, white text, whole workbooks behind charts, the cut-off part of cropped pictures, template and folder paths, editing time |
| Excel | Hidden sheets, including the kind Excel does not list, hidden and filtered rows and columns, cells made to look empty, the full data behind pivot tables, values copied from other workbooks, deleted text left in the file, database connections, printer and network names |
| PowerPoint | Speaker notes, hidden slides, objects switched off or parked outside the slide, comments, workbooks behind charts |
| PDF | Text under black boxes, redactions marked but never applied, text in the same colour as its background, cropped-off areas, hidden layers, earlier versions still inside the file, comments, attachments |
| Photos | Exact location, camera serial number, the video inside motion photos, the preview from before you cropped, leftovers of an old screenshot, AI prompts (JPEG, PNG, WebP, HEIC, SVG) |
| Videos | Location, date, phone model, movement tracks (MP4, MOV) |
| Zip | All of the above for every file inside, plus keys, passwords, `.git` history and system leftovers |

![The report for a Word proposal, with deleted wording and a private comment highlighted in yellow.](assets/proposal.png)

## Command line

Needs Node 20.12 or newer. No dependencies.

```bash
npx github:aijacob/spillcheck contract.docx
npx github:aijacob/spillcheck ./outbox --clean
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

```js
import { scan, clean } from 'spillcheck';

const report = scan(bytes);              // { status, findings, warnings }
const { bytes: safe, after } = await clean(bytes, { keep: ['author'] });
```

## GitHub Action

Stops a pull request that adds a leaky document. Recovered text stays out of the log unless you ask for it.

```yaml
- uses: actions/checkout@v7
- uses: aijacob/spillcheck@v1.0.0
  with:
    path: docs public
```

With [pre-commit](https://pre-commit.com):

```yaml
- repo: https://github.com/aijacob/spillcheck
  rev: v1.0.0
  hooks:
    - id: spillcheck
```

## Agent skill

Coding agents attach and publish files too. This teaches them to check first, and never to call an unreadable file safe.

```bash
npx skills add aijacob/spillcheck
```

## How cleaning works

- **PDF:** the file is written again from scratch. Hidden letters are cut out of the drawing instructions, so there is nothing left to select under a box. The gap they leave is merged into one, so the width of single letters is not given away. Earlier versions are not copied over.
- **Excel:** hidden sheets, rows and columns are deleted. Formulas that used them become fixed values. All other formulas keep working.
- **Word:** tracked changes are accepted the way Word does it, including deleted paragraph marks and table rows.
- **Photos and videos:** only the metadata is touched. Nothing is compressed again, and photos keep the right way up.
- **Every clean copy is checked again** before you get it. If it cannot be verified, it is thrown away and you are told.

Content Credentials and AI labels stay in place on purpose. This is a privacy tool, not a way to hide where a picture came from.

## How it was tested

54 tests run on Linux, macOS and Windows. The engine was also run over public collections of real and deliberately broken files:

| Collection | Files | Result |
| --- | --- | --- |
| [pdf.js test files](https://github.com/mozilla/pdf.js) | 1,133 PDFs | No crashes. 1,101 cleaned. 1,072 of those first pages are identical pixel for pixel; 14 cannot be drawn even before cleaning, one draws differently every time, and 14 lost a comment or attachment icon, cropped-off text or covered words, as intended |
| [Free Law Project x-ray](https://github.com/freelawproject/x-ray) | 27 court PDFs | Finds every bad redaction in the set |
| [Apache POI test files](https://github.com/apache/poi) | 626 Office files | No crashes. 557 cleaned, and the copies open in python-docx, openpyxl and python-pptx unless the original was broken on purpose. The rest are types it refuses, or damaged |
| [exif-samples](https://github.com/ianare/exif-samples) | 101 photos | Pixels identical after cleaning, apart from one file that was already corrupted |

Clean Office copies were also compared with the originals in LibreOffice. They have not been compared in Microsoft Office itself yet. If something looks off there, please [open an issue](https://github.com/aijacob/spillcheck/issues).

One thing the PDF run turned up: files made with the TCPDF library often carry an invisible line saying "Powered by TCPDF". Ten of the test files had it.

## What it cannot do

- It finds hidden content. It does not judge what is written in plain sight, so read your file too.
- It cannot open password protected files, OpenDocument files, or old `.doc`, `.xls` and `.ppt` files. It says so instead of calling them clean.
- Boxes drawn over fax, JBIG2 or JPEG 2000 scans are flagged, but it cannot tell what is below them.
- It cannot tell what a photo shows.
- Cleaning removes a digital signature. Clean first, then sign.
- For court filings or medical records, have a second person check the clean copy.

## Build it yourself

```bash
npm install
npm test
npm run build    # writes docs/index.html, the whole web app in one file
```

Found a file that slips through? That is the most useful bug report there is. Please do not attach real private documents. See [SECURITY.md](SECURITY.md).

## Licence

MIT. Made by [Athul Iyju Jacob](https://athuliyjujacob.com). Fonts are Schibsted Grotesk and Source Serif 4, both under the SIL Open Font License.
