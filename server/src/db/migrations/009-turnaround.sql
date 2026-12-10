CREATE TABLE turnaround_cycle (
  id TEXT PRIMARY KEY CHECK (id = 'current'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  reset_at TEXT,
  reset_load_id TEXT REFERENCES loads(id)
) STRICT;

CREATE TABLE turnaround_items (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
  position INTEGER NOT NULL CHECK (position > 0),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  state TEXT NOT NULL DEFAULT 'unchecked' CHECK (state IN ('unchecked', 'checked', 'not_needed')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0)
) STRICT;

INSERT INTO turnaround_cycle (id) VALUES ('current');
INSERT INTO turnaround_items (id, label, position) VALUES
  ('packers', 'Packers ready', 1), ('instructors', 'Instructors ready', 2),
  ('media', 'Media ready', 3), ('fuel', 'Fuel ready', 4), ('aircraft', 'Aircraft ready', 5);
