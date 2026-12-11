CREATE TABLE group_bookings (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  caller_id TEXT NOT NULL REFERENCES customers(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'canceled', 'dissolved')),
  next_guest INTEGER NOT NULL DEFAULT 2 CHECK (next_guest >= 2),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE preference_groups (
  id TEXT PRIMARY KEY,
  group_booking_id TEXT REFERENCES group_bookings(id),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  scheduled_day TEXT NOT NULL,
  color_key INTEGER NOT NULL CHECK (color_key BETWEEN 0 AND 9),
  short_label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished', 'canceled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE UNIQUE INDEX active_preference_label ON preference_groups(scheduled_day, short_label) WHERE status = 'active';
ALTER TABLE customers ADD COLUMN group_booking_id TEXT REFERENCES group_bookings(id);
ALTER TABLE customers ADD COLUMN preference_group_id TEXT REFERENCES preference_groups(id);
ALTER TABLE customers ADD COLUMN is_placeholder INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1));
ALTER TABLE customers ADD COLUMN uses_group_contact INTEGER NOT NULL DEFAULT 0 CHECK (uses_group_contact IN (0, 1));
CREATE INDEX customers_group_booking ON customers(group_booking_id);
CREATE INDEX customers_preference_group ON customers(preference_group_id);
ALTER TABLE settings ADD COLUMN group_size_limit INTEGER NOT NULL DEFAULT 20 CHECK (group_size_limit BETWEEN 2 AND 100);
ALTER TABLE packages ADD COLUMN jump_type TEXT CHECK (jump_type IN ('tandem', 'fun_jumper', 'aff'));
UPDATE packages SET jump_type = CASE
  WHEN id IN ('demo-aff', 'base-aff') THEN 'aff'
  WHEN id IN ('demo-sport', 'base-sport') THEN 'fun_jumper'
  WHEN id IN ('demo-tandem', 'base-tandem', 'demo-standard') OR photos = 1 OR video = 1 OR flyer = 1 THEN 'tandem'
END;
