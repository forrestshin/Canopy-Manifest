CREATE TABLE staff (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  priority_tier INTEGER CHECK (priority_tier BETWEEN 1 AND 3),
  availability TEXT NOT NULL DEFAULT 'available'
    CHECK (availability IN ('available', 'on_break', 'unavailable')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE staff_roles (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  role TEXT NOT NULL CHECK (role IN ('dzm', 'front_desk', 'instructor', 'pilot')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (staff_id, role)
) STRICT;

CREATE TABLE restrictions (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL CHECK (kind IN ('max_passenger_weight', 'no_back_to_back')),
  weight_limit_lb INTEGER,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'max_passenger_weight' AND weight_limit_lb IS NOT NULL AND weight_limit_lb > 0)
    OR (kind = 'no_back_to_back' AND weight_limit_lb IS NULL))
) STRICT;

CREATE TABLE packages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  phone TEXT NOT NULL CHECK (length(trim(phone)) > 0),
  jump_type TEXT NOT NULL CHECK (jump_type IN ('tandem', 'fun_jumper', 'aff')),
  booking_type TEXT NOT NULL CHECK (booking_type IN ('reservation', 'walk_in')),
  package_id TEXT REFERENCES packages(id),
  scheduled_at TEXT NOT NULL,
  weight_lb INTEGER CHECK (weight_lb > 0),
  weighed_at TEXT,
  arrival_status TEXT NOT NULL DEFAULT 'expected'
    CHECK (arrival_status IN ('expected', 'arrived', 'canceled')),
  waiver_signed INTEGER NOT NULL DEFAULT 0 CHECK (waiver_signed IN (0, 1)),
  payment_status TEXT NOT NULL DEFAULT 'owes' CHECK (payment_status IN ('paid', 'owes')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((weight_lb IS NULL) = (weighed_at IS NULL))
) STRICT;

CREATE TABLE aircraft (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  seat_capacity INTEGER NOT NULL CHECK (seat_capacity > 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE loads (
  id TEXT PRIMARY KEY,
  aircraft_id TEXT NOT NULL REFERENCES aircraft(id),
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  state TEXT NOT NULL DEFAULT 'created'
    CHECK (state IN ('created', 'boarding', 'airborne', 'landed', 'completed', 'delayed', 'canceled')),
  planned_at TEXT,
  delay_reason TEXT,
  boarding_at TEXT,
  airborne_at TEXT,
  landed_at TEXT,
  completed_at TEXT,
  delayed_at TEXT,
  canceled_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (state <> 'delayed' OR (delay_reason IS NOT NULL AND length(trim(delay_reason)) > 0))
) STRICT;

CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  load_id TEXT NOT NULL REFERENCES loads(id),
  staff_id TEXT REFERENCES staff(id),
  customer_id TEXT REFERENCES customers(id),
  person_id TEXT GENERATED ALWAYS AS (coalesce(staff_id, customer_id)) STORED,
  block_type TEXT NOT NULL CHECK (block_type IN ('instructor', 'tandem_passenger', 'media_flyer', 'fun_jumper', 'aff')),
  parent_assignment_id TEXT,
  parent_type TEXT GENERATED ALWAYS AS (
    CASE WHEN parent_assignment_id IS NOT NULL THEN 'instructor' END
  ) STORED,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'completed', 'canceled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((staff_id IS NULL) <> (customer_id IS NULL)),
  CHECK (block_type NOT IN ('instructor', 'media_flyer') OR staff_id IS NOT NULL),
  CHECK ((block_type = 'tandem_passenger') = (parent_assignment_id IS NOT NULL)),
  CHECK (block_type <> 'tandem_passenger' OR customer_id IS NOT NULL),
  UNIQUE (id, load_id, block_type),
  UNIQUE (id, load_id, customer_id, block_type),
  FOREIGN KEY (parent_assignment_id, load_id, parent_type)
    REFERENCES assignments(id, load_id, block_type) DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE UNIQUE INDEX assignments_active_person ON assignments(person_id) WHERE state = 'active';
CREATE UNIQUE INDEX assignments_tandem_per_instructor ON assignments(parent_assignment_id)
  WHERE state <> 'canceled' AND parent_assignment_id IS NOT NULL;
CREATE INDEX assignments_by_load ON assignments(load_id);

CREATE TRIGGER assignments_active_load_insert BEFORE INSERT ON assignments
WHEN NEW.state = 'active' AND EXISTS (
  SELECT 1 FROM loads WHERE id = NEW.load_id AND state IN ('completed', 'canceled')
)
BEGIN
  SELECT RAISE(ABORT, 'Active assignment requires an active load');
END;

CREATE TRIGGER assignments_active_load_update BEFORE UPDATE OF state, load_id ON assignments
WHEN NEW.state = 'active' AND EXISTS (
  SELECT 1 FROM loads WHERE id = NEW.load_id AND state IN ('completed', 'canceled')
)
BEGIN
  SELECT RAISE(ABORT, 'Active assignment requires an active load');
END;

CREATE TRIGGER loads_close_assignments BEFORE UPDATE OF state ON loads
WHEN NEW.state IN ('completed', 'canceled') AND EXISTS (
  SELECT 1 FROM assignments WHERE load_id = OLD.id AND state = 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'Close active assignments before closing the load');
END;

CREATE TABLE jump_completions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL UNIQUE,
  load_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  block_type TEXT GENERATED ALWAYS AS ('tandem_passenger') STORED,
  instructor_id TEXT NOT NULL REFERENCES staff(id),
  passenger_weight_lb INTEGER NOT NULL CHECK (passenger_weight_lb > 0),
  completed_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (load_id, customer_id),
  FOREIGN KEY (assignment_id, load_id, customer_id, block_type)
    REFERENCES assignments(id, load_id, customer_id, block_type)
) STRICT;

CREATE TABLE flags (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id),
  kind TEXT NOT NULL CHECK (kind IN ('restriction', 'overweight')),
  restriction_id TEXT REFERENCES restrictions(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cleared')),
  cleared_by TEXT REFERENCES staff(id),
  cleared_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'restriction') = (restriction_id IS NOT NULL)),
  CHECK ((status = 'open' AND cleared_by IS NULL AND cleared_at IS NULL)
    OR (status = 'cleared' AND cleared_by IS NOT NULL AND cleared_at IS NOT NULL))
) STRICT;

CREATE TABLE readiness_entries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('aircraft', 'fueling', 'instructor')),
  aircraft_id TEXT REFERENCES aircraft(id),
  instructor_id TEXT REFERENCES staff(id),
  load_id TEXT REFERENCES loads(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'ready')),
  estimated_ready_at TEXT,
  started_at TEXT,
  ready_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'instructor' AND instructor_id IS NOT NULL AND aircraft_id IS NULL)
    OR (kind IN ('aircraft', 'fueling') AND aircraft_id IS NOT NULL AND instructor_id IS NULL))
) STRICT;

CREATE TABLE weather_holds (
  id TEXT PRIMARY KEY CHECK (id = 'current'),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  reason TEXT,
  set_by TEXT REFERENCES staff(id),
  set_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (active = 0 OR (reason IS NOT NULL AND length(trim(reason)) > 0
    AND set_by IS NOT NULL AND set_at IS NOT NULL))
) STRICT;

CREATE TABLE settings (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  overweight_limit_lb INTEGER NOT NULL DEFAULT 220 CHECK (overweight_limit_lb > 0),
  turnaround_min_samples INTEGER NOT NULL DEFAULT 3 CHECK (turnaround_min_samples > 0),
  operating_day_start TEXT NOT NULL DEFAULT '00:00'
    CHECK (operating_day_start GLOB '[0-2][0-9]:[0-5][0-9]' AND operating_day_start < '24:00'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES staff(id),
  occurred_at TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_summary TEXT CHECK (before_summary IS NULL OR json_valid(before_summary)),
  after_summary TEXT CHECK (after_summary IS NULL OR json_valid(after_summary)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  role TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (staff_id, role) REFERENCES staff_roles(staff_id, role)
) STRICT;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX sessions_by_expiry ON sessions(expires_at);
