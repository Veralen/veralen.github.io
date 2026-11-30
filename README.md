# Site source

Plain HTML site, built by one Node script with no dependencies. Published at https://veralen.github.io, served by GitHub Pages from the `docs/` folder on `main`.

## Rebuild

```
node build.mjs            # writes docs/
node build.mjs --serve    # builds, then serves docs/ at http://localhost:4173
```

## Where things are

- `content/abyss.md`: the story as Markdown. This is what the build reads.
- `content/figures/`: the eleven charts, as PNG screenshots of the chart widgets in the Claude Doc.
- `content/notes.json`: the real events behind passages in the story. Each note has an `anchor` (a phrase copied exactly from the story, whose first appearance becomes the link), a `title`, a `body`, an optional `story` line and its `links`. The build warns if an anchor is no longer in the text.
- `content/places.json`: where and when each scene happens, for the map in the side menu. Keys are scene headings and the bold place names that open a paragraph, copied exactly. The build warns about a scene with no entry.
- `src/map.mjs`: the hand-drawn coastlines for that map.
- `content/abyss.doc.xml`: the doc tab's markup as last read ("Draft Final Final v1", rev 1466).
- `tools/import_doc.py`: turns that markup into `content/abyss.md`. Open suggestions in the doc are left out unless you pass `--accept`.
- `site.config.json`: site title, author, address, tagline and the front page's list of writing. `story.hideSections` lists sections of the doc the site leaves out (currently the Afterword, which the notes replace).
- `src/style.css`: all styling. The page darkens part by part.
- `docs/`: build output. Do not edit by hand.

## Updating the story from the doc

The build cannot read the Claude Doc itself. After the doc changes, ask Claude to read the tab again, save its markup over `content/abyss.doc.xml`, re-take any changed chart screenshots, then run:

```
python tools/import_doc.py
node build.mjs
```

## Not in the repository

`Abyss V3.md`, `logos/` and `content/abyss.doc.xml` stay on the author's machine. They are listed in `.gitignore`.
