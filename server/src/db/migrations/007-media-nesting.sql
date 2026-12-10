-- Keep the original instructor-parent foreign key and all historic assignment IDs.
ALTER TABLE assignments ADD COLUMN media_parent_id TEXT REFERENCES assignments(id)
  CHECK (media_parent_id IS NULL OR block_type = 'media_flyer');

UPDATE assignments SET state = 'canceled', version = version + 1,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE block_type = 'media_flyer' AND state = 'active'
  AND load_id IN (SELECT id FROM loads WHERE state IN ('created', 'boarding', 'delayed'));

CREATE UNIQUE INDEX assignments_flyer_per_passenger ON assignments(media_parent_id)
  WHERE media_parent_id IS NOT NULL AND state <> 'canceled';

CREATE TRIGGER flyer_parent_insert BEFORE INSERT ON assignments
WHEN NEW.block_type = 'media_flyer' AND NOT EXISTS (
  SELECT 1 FROM assignments p JOIN customers c ON c.id = p.customer_id JOIN packages k ON k.id = c.package_id
  WHERE p.id = NEW.media_parent_id AND p.load_id = NEW.load_id AND p.block_type = 'tandem_passenger'
    AND p.state <> 'canceled' AND (NEW.state <> 'active' OR p.state = 'active') AND k.flyer = 1
)
BEGIN SELECT RAISE(ABORT, 'Media flyer requires an eligible tandem passenger on the same load'); END;

CREATE TRIGGER flyer_parent_update BEFORE UPDATE OF media_parent_id, state, load_id, block_type ON assignments
WHEN NEW.block_type = 'media_flyer' AND (NEW.state = 'active' OR NEW.media_parent_id IS NOT OLD.media_parent_id)
  AND NOT EXISTS (
    SELECT 1 FROM assignments p JOIN customers c ON c.id = p.customer_id JOIN packages k ON k.id = c.package_id
    WHERE p.id = NEW.media_parent_id AND p.load_id = NEW.load_id AND p.block_type = 'tandem_passenger'
      AND p.state <> 'canceled' AND (NEW.state <> 'active' OR p.state = 'active') AND k.flyer = 1
  )
BEGIN SELECT RAISE(ABORT, 'Media flyer requires an eligible tandem passenger on the same load'); END;
