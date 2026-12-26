# Changelog

## 1.0.3

- A damaged Word, Excel or PowerPoint file of about 1 KB could freeze spillcheck, on the command line and in the web page. Broken files are now read once and quickly, whatever is wrong with them.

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
