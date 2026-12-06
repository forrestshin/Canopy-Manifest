ALTER TABLE staff ADD COLUMN is_media_flyer INTEGER NOT NULL DEFAULT 0
  CHECK (is_media_flyer IN (0, 1));

CREATE INDEX customers_by_schedule ON customers(scheduled_at);
CREATE INDEX audit_events_by_entity ON audit_events(entity, entity_id, occurred_at);
