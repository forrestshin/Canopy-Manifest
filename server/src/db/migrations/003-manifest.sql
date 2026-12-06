ALTER TABLE settings ADD COLUMN load_duration_minutes INTEGER NOT NULL DEFAULT 30
  CHECK (load_duration_minutes BETWEEN 1 AND 180);

ALTER TABLE jump_completions RENAME TO tandem_completions_legacy;

CREATE TABLE jump_completions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL UNIQUE,
  load_id TEXT NOT NULL,
  customer_id TEXT,
  block_type TEXT NOT NULL DEFAULT 'tandem_passenger',
  instructor_id TEXT REFERENCES staff(id),
  passenger_weight_lb INTEGER CHECK (passenger_weight_lb > 0),
  completed_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (block_type <> 'tandem_passenger' OR (
    customer_id IS NOT NULL AND instructor_id IS NOT NULL AND passenger_weight_lb IS NOT NULL
  )),
  UNIQUE (load_id, customer_id),
  FOREIGN KEY (assignment_id, load_id, block_type) REFERENCES assignments(id, load_id, block_type),
  FOREIGN KEY (assignment_id, load_id, customer_id, block_type)
    REFERENCES assignments(id, load_id, customer_id, block_type)
) STRICT;

INSERT INTO jump_completions
  (id, assignment_id, load_id, customer_id, block_type, instructor_id, passenger_weight_lb,
   completed_at, version, created_at, updated_at)
SELECT id, assignment_id, load_id, customer_id, block_type, instructor_id, passenger_weight_lb,
  completed_at, version, created_at, updated_at
FROM tandem_completions_legacy;

DROP TABLE tandem_completions_legacy;

CREATE INDEX assignments_by_person ON assignments(person_id, state);
