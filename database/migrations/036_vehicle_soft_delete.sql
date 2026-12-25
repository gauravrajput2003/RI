-- Vehicle soft delete. Rows (and their locations, events and trip history) are never removed.
-- Existing vehicles keep deleted_at NULL, so nothing changes for them.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
-- A deleted vehicle's tracker is released (and marked deleted) so the same IMEI can be added again.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- The vehicle number only has to be unique among vehicles that have not been deleted.
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_vehicle_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS vehicles_vehicle_number_live_idx ON vehicles (vehicle_number) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS vehicles_live_owner_idx ON vehicles (owner_id) WHERE deleted_at IS NULL;
