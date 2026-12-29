import { query } from '../../db/pool.js';
import { activityQuery, gpsReceiptJoin } from '../vehicles/activity.js';

// Ownership is derived only from persisted relationships, never request filters.
export const listDevices = (owner: string, limit: number) => activityQuery(`
  SELECT d.*,ds.state AS activity_state,d.active AND v.active AS activity_active,
    COALESCE(gps_receipt.server_received_at,a.assigned_at) AS gps_clock_at FROM devices d
  JOIN vehicle_device_assignments a ON a.device_id=d.id AND a.unassigned_at IS NULL
  JOIN vehicles v ON v.id=a.vehicle_id AND v.deleted_at IS NULL
  LEFT JOIN device_status ds ON ds.device_id=d.id
  ${gpsReceiptJoin('d.id','v.id','a.assigned_at')}
  WHERE v.owner_id=$1 AND d.deleted_at IS NULL
  ORDER BY d.created_at DESC LIMIT $2`, [owner, limit]);

// A device may move between customers. Its current assignment cannot grant
// access to historical events; only the event's recorded vehicle does that.
export const listEvents = (owner: string, limit: number) => query(`
  SELECT e.* FROM events e JOIN vehicles v ON v.id=e.vehicle_id AND v.deleted_at IS NULL
  WHERE v.owner_id=$1 ORDER BY e.created_at DESC LIMIT $2`, [owner, limit]);

export const listGroups = (owner: string, limit: number) => query(
  'SELECT * FROM groups WHERE owner_id=$1 ORDER BY created_at DESC LIMIT $2', [owner, limit]);

export const listSubscriptions = (owner: string, limit: number) => query(
  'SELECT * FROM subscriptions WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2', [owner, limit]);
