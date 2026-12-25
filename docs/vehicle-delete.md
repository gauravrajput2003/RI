# Deleting a vehicle (soft delete)

`DELETE /api/v1/fleet-vehicles/:id` (Vehicles page, red **Delete** button next to **Edit**).

- **Who:** SUPER_ADMIN, or an ADMIN who has the `vehicle.delete` permission (grant or revoke it per admin on
  `/super-admin/permissions`, the "Vehicle delete" checkbox). Only vehicles inside the caller's own hierarchy can be
  deleted. Other roles get `403`. A vehicle that does not exist, is outside the caller's scope or is already deleted
  returns `404`.
- **What is kept:** the `vehicles` row (`deleted_at`, `deleted_by`) and all of its locations, events and trip history.
  Nothing is removed from the database.
- **What disappears:** the vehicle is left out of the vehicle list, status counts, search, dashboard and map, playback,
  reports and exports, geofence/alert selectors, driver and relay actions, and live socket access.
- **What happens to the tracker:** its assignment is closed and the device row is marked `active=false`,
  `deleted_at=now()`. The GPS listener only accepts active, non-deleted devices, so packets from it are ignored
  (there is no IMEI cache to flush).
- **Adding it again:** the vehicle number is unique only among non-deleted vehicles
  (`vehicles_vehicle_number_live_idx`). Adding the same IMEI re-uses and re-activates the retired device row.
- **Also closed on delete:** the current driver assignment and parking mode.

Migration: `database/migrations/036_vehicle_soft_delete.sql` (run `pnpm migrate`).
The older owner-scoped `DELETE /api/v1/vehicles/:id` keeps its original behaviour (marks the vehicle inactive).
