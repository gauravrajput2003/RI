-- GT06 terminal status (heartbeat 0x13 / alarm 0x16). Nullable on purpose: existing
-- rows stay NULL ("unknown"), never false/true. No data is rewritten.
ALTER TABLE device_status ADD COLUMN IF NOT EXISTS current_charging boolean;
ALTER TABLE device_status ADD COLUMN IF NOT EXISTS current_voltage_level smallint;
ALTER TABLE device_status ADD COLUMN IF NOT EXISTS current_gps_on boolean;
ALTER TABLE device_status ADD COLUMN IF NOT EXISTS current_relay_cut boolean;
ALTER TABLE device_status ADD COLUMN IF NOT EXISTS status_reported_at timestamptz;
