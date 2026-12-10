CREATE TABLE appearance_settings (
  id TEXT PRIMARY KEY CHECK (id = 'current'),
  seed TEXT NOT NULL CHECK (length(seed) = 7 AND substr(seed, 1, 1) = '#' AND substr(seed, 2) NOT GLOB '*[^0-9a-f]*'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

INSERT INTO appearance_settings (id, seed) VALUES ('current', '#316347');
