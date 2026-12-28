CREATE INDEX IF NOT EXISTS locations_vehicle_saved_address_idx
  ON locations (vehicle_id, server_received_at DESC, id DESC)
  WHERE metadata ? 'address' AND NULLIF(btrim(metadata->>'address'), '') IS NOT NULL;
