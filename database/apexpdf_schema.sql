-- ApexPDF Reader - logical data model (SQL, SQLite dialect)
-- Original work: Copyright Mozilla Foundation and PDF.js contributors.
-- Modifications: Copyright 2026 ApexPDF Reader authors. Apache License 2.0.
--
-- IMPORTANT: in the application the data lives in the browser (IndexedDB) and
-- the executable creation/upgrade script is web/apexpdf/db.js (MIGRATIONS).
-- This file is the equivalent relational model: it documents the design, can be
-- run in any SQLite client and is used to draw the entity-relationship diagram.
-- Dates are stored as milliseconds since the Unix epoch (Date.now()).

PRAGMA foreign_keys = ON;

-- Version control of the schema (IndexedDB uses its own version number).
CREATE TABLE IF NOT EXISTS schema_version (
  version    INTEGER NOT NULL,
  applied_at INTEGER NOT NULL
);

-- ---------------------------------------------------------------- v1 ------
CREATE TABLE documents (
  fingerprint     TEXT    PRIMARY KEY,               -- PDF.js document id
  title           TEXT,
  url             TEXT,                              -- NULL for local files
  num_pages       INTEGER CHECK (num_pages IS NULL OR num_pages > 0),
  first_opened_at INTEGER NOT NULL,
  last_opened_at  INTEGER NOT NULL,
  times_opened    INTEGER NOT NULL DEFAULT 0 CHECK (times_opened >= 0),
  is_favorite     INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1)),
  -- View state (was the JSON in localStorage["pdfjs.history"])
  last_page       INTEGER,
  zoom            TEXT,
  scroll_left     TEXT,
  scroll_top      TEXT,
  rotation        INTEGER,
  sidebar_view    INTEGER,
  scroll_mode     INTEGER,
  spread_mode     INTEGER
);
CREATE INDEX idx_documents_last_opened ON documents (last_opened_at);
CREATE INDEX idx_documents_favorite    ON documents (is_favorite);

CREATE TABLE bookmarks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint TEXT    NOT NULL REFERENCES documents (fingerprint) ON DELETE CASCADE,
  page        INTEGER NOT NULL CHECK (page >= 1),
  note        TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_bookmarks_fingerprint ON bookmarks (fingerprint);

CREATE TABLE tags (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT    NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 30)
);

-- N:M relation between documents and tags
CREATE TABLE document_tags (
  fingerprint TEXT    NOT NULL REFERENCES documents (fingerprint) ON DELETE CASCADE,
  tag_id      INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (fingerprint, tag_id)
);
CREATE INDEX idx_document_tags_tag ON document_tags (tag_id);

CREATE TABLE reading_sessions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint  TEXT    NOT NULL REFERENCES documents (fingerprint) ON DELETE CASCADE,
  started_at   INTEGER NOT NULL,
  ended_at     INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  max_page     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sessions_fingerprint ON reading_sessions (fingerprint);
CREATE INDEX idx_sessions_started_at  ON reading_sessions (started_at);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

INSERT INTO schema_version (version, applied_at) VALUES (1, strftime('%s','now') * 1000);

-- --------------------------------------------------- example queries ------
-- Library, most recent first, with reading progress:
--   SELECT title, last_page, num_pages,
--          ROUND(100.0 * last_page / num_pages) AS progress_pct
--   FROM documents ORDER BY last_opened_at DESC;
--
-- Documents with a given tag:
--   SELECT d.title FROM documents d
--   JOIN document_tags dt ON dt.fingerprint = d.fingerprint
--   JOIN tags t ON t.id = dt.tag_id WHERE t.name = 'examen';
--
-- Total reading time per document:
--   SELECT d.title, SUM(s.duration_sec) AS seconds
--   FROM reading_sessions s JOIN documents d USING (fingerprint)
--   GROUP BY d.fingerprint ORDER BY seconds DESC;
