# Changelog

## Unreleased

- The licence is now Apache 2.0 instead of MIT, with a NOTICE file that credits Athul Iyju Jacob. Versions already released stay under MIT.

## 1.0.3

A damaged or hostile file can no longer freeze the check.

- A 2 KB Word, Excel or PowerPoint file with tags that were opened and never closed kept the check busy without end. The same was true for some damaged PDFs and SVG drawings. All of them are now read in one pass.
- Cleaning a document with tens of thousands of tracked changes, or a workbook with long chains of defined names, no longer slows down with every change.
- Text nested more than 1,000 levels deep is refused with a clear message. Out of 6,600 real documents, the deepest had 64.

Reports and clean copies of 8,500 public files are the same as before, apart from three that somebody corrupted on purpose.

## 1.0.2

Safer with files from strangers.

- A small Word file or PDF made to unpack into something huge could use up all memory and crash the check. It is now refused with a clear message.
- A PDF page with millions of shapes or letters was only read in part and could still be called clean. It now says which page was not fully checked, and no clean copy is made.
- Text and file names can no longer send control codes to your terminal or commands to a GitHub build log.
- A broken or circular shortcut inside a folder no longer stops the check. Shortcuts inside folders are skipped.

## 1.0.1

- Available on npm: `npx spillcheck`.
- The GitHub Action is now tested on every push, with files that must fail and clean copies that must pass.

## 1.0.0

First release. Checks and cleans Word, Excel, PowerPoint, PDF, JPEG, PNG, WebP, HEIC, SVG, MP4, MOV and zip files, in the browser, on the command line, in GitHub Actions and from coding agents.
