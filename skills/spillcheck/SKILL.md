---
name: spillcheck
description: Check a document, photo, video or zip for hidden content before it is sent, published, attached or committed, and make a clean copy. Use when the user is about to email, share, upload or publish a Word, Excel, PowerPoint or PDF file or a photo; asks to remove metadata, tracked changes, comments, speaker notes or location data; asks whether a redaction really worked; or wants to know what a file reveals.
---

# spillcheck

Finds what a file gives away without showing it: tracked changes, comments, hidden sheets and rows, pivot data, speaker notes, text under black boxes, earlier PDF versions, photo locations, names and folder paths.

## Check

```bash
npx github:aijacob/spillcheck <file or folder> --json
```

Each result has a `status`:

- `spilling`: someone can read something the sender did not mean to share. Do not send the file. Say what was found and offer a clean copy.
- `notes`: nothing hidden, but it carries names, dates or device details. Mention them in one line.
- `clean`: nothing found.
- `blocked`: the file could not be checked. Say so. Never describe it as safe.

`findings[].evidence[].text` is the recovered content. Quote it to the user who owns the file, and to nobody else. Do not paste it into commit messages, pull requests, tickets or logs. Use `--hush` when the output goes anywhere shared.

## Clean

```bash
npx github:aijacob/spillcheck <file> --clean
```

This writes `<name>-clean.<ext>` next to the original, checks the copy again, and never changes the original. Use `--keep comments,author` to leave some findings in. Run `--list` for all ids.

Before cleaning, tell the user when it matters:

- Tracked changes are accepted. If they still need to reject some, they should do that first.
- Hidden sheets, rows and columns are deleted, and formulas that used them become fixed values.
- Cleaning removes a digital signature. Clean first, then sign.

Findings with `fix: "manual"` need the user. Pass on the "To fix" line from the normal output.

## Limits

It does not judge visible text, does not look at what a photo shows, and cannot open password protected or old .doc, .xls and .ppt files.
