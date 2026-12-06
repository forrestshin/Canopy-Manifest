ALTER TABLE flags RENAME TO legacy_flags;
ALTER TABLE restrictions RENAME TO legacy_restrictions;

CREATE TABLE restrictions (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL CHECK (kind IN ('max_passenger_weight', 'no_back_to_back', 'operational_note')),
  weight_limit_lb INTEGER,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    (kind = 'max_passenger_weight' AND weight_limit_lb IS NOT NULL AND weight_limit_lb > 0 AND note IS NULL) OR
    (kind = 'no_back_to_back' AND weight_limit_lb IS NULL AND note IS NULL) OR
    (kind = 'operational_note' AND weight_limit_lb IS NULL AND note IS NOT NULL AND length(trim(note)) BETWEEN 1 AND 140)
  )
) STRICT;

INSERT INTO restrictions (id, staff_id, kind, weight_limit_lb, active, version, created_at, updated_at)
SELECT id, staff_id, kind, weight_limit_lb, active, version, created_at, updated_at FROM legacy_restrictions;

CREATE TABLE flags (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id),
  kind TEXT NOT NULL CHECK (kind IN ('restriction', 'overweight')),
  restriction_id TEXT REFERENCES restrictions(id),
  reason TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cleared')),
  cleared_by TEXT REFERENCES staff(id),
  cleared_at TEXT,
  retired_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'restriction') = (restriction_id IS NOT NULL)),
  CHECK ((status = 'open' AND cleared_by IS NULL AND cleared_at IS NULL)
    OR (status = 'cleared' AND cleared_by IS NOT NULL AND cleared_at IS NOT NULL))
) STRICT;

INSERT INTO flags (id, assignment_id, kind, restriction_id, reason, fingerprint, status, cleared_by, cleared_at, retired_at, version, created_at, updated_at)
SELECT id, assignment_id, kind, restriction_id,
  CASE kind WHEN 'overweight' THEN 'Passenger over the configured limit' ELSE 'Operational restriction' END,
  'legacy', status, cleared_by, cleared_at, updated_at, version, created_at, updated_at FROM legacy_flags;

DROP TABLE legacy_flags;
DROP TABLE legacy_restrictions;
CREATE UNIQUE INDEX flags_live_condition ON flags(assignment_id, kind, coalesce(restriction_id, '')) WHERE retired_at IS NULL;
CREATE INDEX restrictions_by_staff ON restrictions(staff_id, active);
CREATE INDEX tandem_completions_by_time ON jump_completions(instructor_id, completed_at) WHERE block_type = 'tandem_passenger';
