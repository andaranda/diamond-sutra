# Diamond Sutra parallel reader

A static website for comparing versions and translations of the Diamond Sutra.

## Folders

| Path | What it holds |
|---|---|
| `index.html`, `assets/` | the site itself |
| `data/manifest.json` | list of versions: translator, date, source, usage terms |
| `data/source/04/*.txt` | each text exactly as received, section 4 |
| `data/units/04.json` | the meaning units of section 4 |
| `data/text/04/*.json` | each text cut into phrases and linked to units |
| `tools/check.py` | checks the data files; GitHub runs it on every upload |

The `04` in these paths is the section number.

## The data

A unit is a numbered piece of meaning, such as `1.03` (section 4, third unit).
No version is the master: a unit may come from any of them.

```json
{ "units": [ { "id": "1.01", "label": "short note in your own words" } ] }
```

A text file is a list of segments, in that version's own order. Joined together
they must match the file in `data/source/`.

```json
{ "absent": ["1.04"],
  "segments": [
    { "text": "…", "units": ["1.01"], "status": "draft" },
    { "text": "…", "units": [], "extra": true },
    { "text": "…" }
  ] }
```

- `status`: `draft` (machine) or `checked` (by hand)
- `unsure`: true for a doubtful link; `note`: any comment
- `extra`: text with no equivalent elsewhere
- `absent`: units confirmed missing from this version
- A unit split into pieces: give each piece the same ID. Different order needs nothing special.
- A segment with no units and no `extra` is punctuation or not linked yet.

## Adding a version

1. Put the original text in `data/source/04/myversion.txt`.
2. Add `data/text/04/myversion.json`.
3. Add an entry with `"id": "myversion"` to `data/manifest.json`
   (`"dir": "rtl"` for right-to-left; language `mn-Mong` displays vertically).

## Correcting links

1. Open the site and press **Edit links**.
2. Tap a phrase. Turn unit numbers on or off, split or join, mark **Checked**.
3. Press **Download corrected file**. Edits stay in that browser until you upload.
4. On GitHub, open `data/text/04`, choose **Add file → Upload files**, drop in the file, and **Commit changes**.

To add a new unit, edit `data/units/04.json` first.
The downloaded name must match the old one exactly (no ` (1)` added).

## Sources and permissions

- `sources.html` is the public list of versions, built from `data/manifest.json`.
- `PERMISSIONS.md` records where each permission request stands. It is not linked
  from the site, but the repository is public, so anyone can read it.

## Removing a version

1. Delete its entry in `data/manifest.json`.
2. Delete `data/text/*/ID.json` and `data/source/*/ID.txt` in every section.
3. Delete its row in `PERMISSIONS.md`.

The repository's history still holds deleted files until the history is rewritten.

## Viewing on your own computer

Run `python3 -m http.server` in this folder, then open http://localhost:8000.
Opening `index.html` directly will not load the data.
