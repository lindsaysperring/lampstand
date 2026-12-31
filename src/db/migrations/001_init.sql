-- Lampstand v1 schema (plan section 4.2)
-- Applied once by the PRAGMA user_version migration runner in src/db/client.ts.
-- Foreign keys are enabled per connection by the client (PRAGMA foreign_keys = ON).

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS plan_section (
  number     INTEGER PRIMARY KEY,
  title      TEXT NOT NULL,
  books_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_day (
  section   INTEGER NOT NULL REFERENCES plan_section(number),
  day       INTEGER NOT NULL,
  bible_raw TEXT NOT NULL DEFAULT '',   -- verbatim plan text for QA / rebuild
  sop_raw   TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (section, day)
);

-- Resolved SOP spans (multi-span sections supported via ord)
CREATE TABLE IF NOT EXISTS sop_range (
  id          INTEGER PRIMARY KEY,
  section     INTEGER NOT NULL,
  day         INTEGER NOT NULL,
  ord         INTEGER NOT NULL DEFAULT 0,
  book_code   TEXT NOT NULL,
  raw_span    TEXT NOT NULL,
  start_seq   INTEGER,                  -- NULL = unresolved
  end_seq     INTEGER,
  start_page  TEXT,
  end_page    TEXT,
  issues_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE (section, day, ord, raw_span)
);

-- Imported SOP books (paragraph index); multiple editions per code possible
CREATE TABLE IF NOT EXISTS sop_book (
  id              INTEGER PRIMARY KEY,
  code            TEXT NOT NULL,
  title           TEXT NOT NULL,
  file_name       TEXT NOT NULL,
  sha256          TEXT NOT NULL,
  epub_title      TEXT,
  imported_at     TEXT NOT NULL,
  paragraph_count INTEGER NOT NULL,
  page_min        INTEGER,
  page_max        INTEGER,
  intro_pages_json TEXT,
  is_active       INTEGER NOT NULL DEFAULT 1,
  UNIQUE (code, sha256)
);

CREATE TABLE IF NOT EXISTS sop_paragraph (
  book_id            INTEGER NOT NULL REFERENCES sop_book(id) ON DELETE CASCADE,
  seq                INTEGER NOT NULL,
  page_label         TEXT,
  para_index_on_page INTEGER,
  letter             TEXT,
  chapter            TEXT,
  text               TEXT NOT NULL,
  PRIMARY KEY (book_id, seq)
);

CREATE INDEX IF NOT EXISTS ix_sop_para_page ON sop_paragraph(book_id, page_label);

-- Resolved Bible ranges per day (references only; text stays in the user's module)
CREATE TABLE IF NOT EXISTS bible_range (
  id            INTEGER PRIMARY KEY,
  section       INTEGER NOT NULL,
  day           INTEGER NOT NULL,
  ord           INTEGER NOT NULL DEFAULT 0,
  raw_part      TEXT NOT NULL,
  book_number   INTEGER NOT NULL,
  book_abbr     TEXT NOT NULL,
  start_chapter INTEGER NOT NULL,
  start_verse   INTEGER,
  end_chapter   INTEGER NOT NULL,
  end_verse     INTEGER,
  verse_count   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS ix_bible_range_day ON bible_range(section, day);

-- Progress: current state + append-only full log
CREATE TABLE IF NOT EXISTS progress (
  section          INTEGER NOT NULL,
  day              INTEGER NOT NULL,
  bible_done_at    TEXT,                -- UTC ISO-8601; NULL = unchecked
  sop_done_at      TEXT,
  day_completed_at TEXT,                -- derived: moment day became complete; NULL if not complete
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (section, day)
);

CREATE TABLE IF NOT EXISTS progress_event (
  id       INTEGER PRIMARY KEY,
  section  INTEGER NOT NULL,
  day      INTEGER NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('bible', 'sop')),
  action   TEXT NOT NULL CHECK (action IN ('check', 'uncheck')),
  at       TEXT NOT NULL                -- UTC ISO-8601
);

CREATE INDEX IF NOT EXISTS ix_progress_event_day ON progress_event(section, day, at);
CREATE INDEX IF NOT EXISTS ix_progress_completed ON progress(section, day_completed_at);

-- Multiple MyBible modules supported; active one selected by user (active_bible_id in meta)
CREATE TABLE IF NOT EXISTS imported_bible (
  id               INTEGER PRIMARY KEY,
  file_name        TEXT NOT NULL,
  sha256           TEXT NOT NULL,
  stored_path      TEXT NOT NULL,
  translation      TEXT,
  language         TEXT,
  verse_count      INTEGER,
  book_count       INTEGER,
  versification    TEXT,
  schema_info_json TEXT,
  imported_at      TEXT NOT NULL,
  UNIQUE (sha256)
);

INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1');
