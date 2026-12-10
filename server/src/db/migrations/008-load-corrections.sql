ALTER TABLE jump_completions ADD COLUMN voided_at TEXT;
ALTER TABLE jump_completions ADD COLUMN voided_by TEXT REFERENCES staff(id);
ALTER TABLE jump_completions ADD COLUMN void_reason TEXT;
ALTER TABLE audit_events ADD COLUMN group_id TEXT;
