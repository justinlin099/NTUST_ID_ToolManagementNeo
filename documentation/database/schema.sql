-- Tool Management Neo: structure only, no application or personal data.

-- Generated from a fresh Store and an empty synthetic legacy import.

-- legacy_raw is normally created only when importing a legacy database.

-- This DDL does not initialize settings, staff or migration markers.

PRAGMA foreign_keys = ON;

PRAGMA journal_mode = WAL;

PRAGMA busy_timeout = 5000;

CREATE TABLE app_migrations (name TEXT PRIMARY KEY, at TEXT NOT NULL);

CREATE TABLE audit (id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);

CREATE TABLE cards (uid TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id), active INTEGER NOT NULL DEFAULT 1, bound_at TEXT NOT NULL, bound_by TEXT NOT NULL, revoked_at TEXT);

CREATE TABLE legacy_imports (fingerprint TEXT PRIMARY KEY, at TEXT NOT NULL, report TEXT NOT NULL);

-- Optional: legacy import preservation table.
CREATE TABLE legacy_raw (id TEXT PRIMARY KEY,import_id TEXT NOT NULL,source_table TEXT NOT NULL,source_row INTEGER NOT NULL,raw_json TEXT NOT NULL);

CREATE TABLE loan_items (id TEXT PRIMARY KEY, loan_id TEXT NOT NULL REFERENCES loans(id), tool_id TEXT REFERENCES tools(id), tool_name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0));

CREATE TABLE loans (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id), member_name TEXT NOT NULL, student_no TEXT NOT NULL, phone TEXT NOT NULL, borrowed_at TEXT NOT NULL, due_at TEXT, staff_id TEXT REFERENCES staff(id), staff_name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', legacy INTEGER NOT NULL DEFAULT 0, request_id TEXT NOT NULL UNIQUE);

CREATE TABLE members (id TEXT PRIMARY KEY, student_no TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)), created_at TEXT NOT NULL);

CREATE TABLE returns (id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES loan_items(id), quantity INTEGER NOT NULL CHECK(quantity>0), returned_at TEXT NOT NULL, staff_id TEXT REFERENCES staff(id), staff_name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', request_id TEXT NOT NULL, UNIQUE(item_id,request_id));

CREATE TABLE schema_version (version INTEGER PRIMARY KEY);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE staff (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('admin','assistant')), enabled INTEGER NOT NULL DEFAULT 1);

CREATE TABLE staff_cards (uid TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES staff(id), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), bound_at TEXT NOT NULL);

CREATE TABLE tools (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, category TEXT NOT NULL DEFAULT '一般工具', total INTEGER NOT NULL CHECK(total>=0), valuable INTEGER NOT NULL DEFAULT 0, quick INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '');

CREATE INDEX idx_items_loan ON loan_items(loan_id);

CREATE INDEX idx_loan_member ON loans(member_id);

CREATE INDEX idx_returns_item ON returns(item_id);

INSERT OR IGNORE INTO schema_version(version) VALUES(1);
