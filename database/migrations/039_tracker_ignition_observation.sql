-- Only explicit heartbeat ignition reports refresh this observation.
ALTER TABLE device_status ADD COLUMN heartbeat_ignition boolean, ADD COLUMN heartbeat_ignition_at timestamptz;

CREATE OR REPLACE FUNCTION relay_command_snapshot(target uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object(
  'id',v.id,'owner_id',v.owner_id,'vehicle_number',v.vehicle_number,'vehicle_type',v.vehicle_type,
  'active',v.active,'relay_configured',v.relay_configured,'assignment_count',
  (SELECT count(*) FROM vehicle_device_assignments WHERE vehicle_id=v.id AND unassigned_at IS NULL),
  'assignment_id',a.id,'assigned_at',a.assigned_at,'device_id',d.id,'device_active',d.active,
  'device_owner_matches',d.owner_id=v.owner_id,'protocol',d.protocol,'relay_profile',d.relay_profile,
  'last_seen_at',d.last_seen_at,'connection_id',c.connection_id,'connection_expires_at',c.expires_at,
  'gps_valid',l.gps_valid,'latitude',l.latitude,'longitude',l.longitude,'speed',l.speed,
  'tracker_timestamp',l.tracker_timestamp,'server_received_at',l.server_received_at,
  'current_speed',s.current_speed,'ignition',CASE WHEN s.current_ignition IS TRUE OR s.heartbeat_ignition IS TRUE THEN true WHEN s.current_ignition IS FALSE AND s.heartbeat_ignition IS FALSE THEN false END,'heartbeat_at',s.heartbeat_ignition_at)
 FROM vehicles v
 LEFT JOIN LATERAL(SELECT * FROM vehicle_device_assignments WHERE vehicle_id=v.id AND unassigned_at IS NULL ORDER BY assigned_at DESC LIMIT 1) a ON true
 LEFT JOIN devices d ON d.id=a.device_id LEFT JOIN device_status s ON s.device_id=d.id
 LEFT JOIN tracker_connections c ON c.device_id=d.id AND c.protocol=d.protocol
 LEFT JOIN LATERAL(SELECT * FROM locations WHERE vehicle_id=v.id AND device_id=d.id AND server_received_at>=a.assigned_at ORDER BY server_received_at DESC,id DESC LIMIT 1) l ON true
 WHERE v.id=target
$$;
