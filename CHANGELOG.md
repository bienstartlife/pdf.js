# Changelog — ApexPDF Reader

Modified version of PDF.js (Apache License 2.0). Only the changes of this
module are listed here; see git history for the rest.

## Bookmarks, reading progress and statistics

Added
- `web/apexpdf/db.js`: IndexedDB persistence (database `apexpdf`, version 1,
  6 stores: documents, bookmarks, tags, document_tags, reading_sessions,
  settings) with versioned migrations and non-destructive import of the
  original `pdfjs.history` data. Equivalent SQL model: `database/apexpdf_schema.sql`.
- `web/apexpdf/apexpdf.js` and `apexpdf.css`: "Marcadores" dialog (bookmarks
  with notes) and "Progreso" dialog (last page and percentage per document),
  plus reading-time statistics (total and today).
- `database/tests/db.test.mjs`: automated database tests
  (`npm install --no-save fake-indexeddb && node database/tests/db.test.mjs`).

Modified (each file carries a modification notice)
- `web/view_history.js`: view history stored in IndexedDB; the original
  localStorage implementation is kept as fallback (`LegacyViewHistory`).
- `web/viewer.js`: imports `./apexpdf/apexpdf.js`.
- `web/viewer.html`: stylesheet link and two toolbar buttons.
- `gulpfile.mjs`: copies `web/apexpdf/*.css` to the generic build.

Not included
- Library UI, favorites and tags UI, and any rebranding or default-PDF change
  (the project name, logo, favicon and title are not modified). The `tags` and `document_tags` stores exist in the
  schema but have no interface yet.
