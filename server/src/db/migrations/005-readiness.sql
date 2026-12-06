ALTER TABLE readiness_entries RENAME TO readiness_entries_legacy;

CREATE TABLE readiness_entries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('aircraft', 'fueling', 'instructor')),
  aircraft_id TEXT REFERENCES aircraft(id),
  instructor_id TEXT REFERENCES staff(id),
  load_id TEXT REFERENCES loads(id),
  status TEXT NOT NULL DEFAULT 'pending',
  estimated_ready_at TEXT,
  started_at TEXT,
  ready_at TEXT,
  actor_id TEXT REFERENCES staff(id),
  status_actor_id TEXT REFERENCES staff(id),
  status_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    (kind = 'instructor' AND instructor_id IS NOT NULL AND aircraft_id IS NULL AND status IN ('pending','ready'))
    OR (kind = 'aircraft' AND aircraft_id IS NOT NULL AND instructor_id IS NULL AND status IN ('pending','ready','fueling','out_of_service'))
    OR (kind = 'fueling' AND aircraft_id IS NOT NULL AND instructor_id IS NULL AND status IN ('pending','ready','in_progress'))
  )
) STRICT;

INSERT INTO readiness_entries
  (id, kind, aircraft_id, instructor_id, load_id, status, estimated_ready_at, started_at, ready_at, version, created_at, updated_at, status_at)
SELECT id, kind, aircraft_id, instructor_id, load_id,
  CASE WHEN kind = 'aircraft' AND status = 'in_progress' THEN 'fueling'
       WHEN kind = 'instructor' AND status = 'in_progress' THEN 'pending' ELSE status END,
  estimated_ready_at, started_at, ready_at, version, created_at, updated_at, updated_at
FROM readiness_entries_legacy ORDER BY rowid;

DROP TABLE readiness_entries_legacy;
CREATE INDEX readiness_by_aircraft ON readiness_entries(kind, aircraft_id);
CREATE INDEX readiness_by_instructor ON readiness_entries(kind, instructor_id);
CREATE INDEX readiness_by_completion ON readiness_entries(ready_at);

INSERT INTO weather_holds (id) VALUES ('current') ON CONFLICT(id) DO NOTHING;
