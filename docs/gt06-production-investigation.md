# HY12AY1010 GPS investigation

## Findings from the working repository

| Stage | Evidence | Finding |
|---|---|---|
| TCP ingress | `services/tracker/src/server.ts:18`, `services/tracker/src/transport/tcp-session.ts:33`, `services/tracker/src/protocols/framing/gt06-family-framer.ts:8` | One receipt timestamp per TCP chunk. The framer extracts multiple complete frames and retains trailing incomplete bytes. Closely spaced receipt timestamps alone cannot establish the device upload schedule. |
| Session close | `services/tracker/src/transport/tcp-session.ts:43`, `services/tracker/src/transport/tcp-session.ts:90` | The previous queue skipped complete frames when the socket had been destroyed. A local reset regression reproduced the loss. The fix drains accepted frames and skips binding a closed socket. Idle timeout and service shutdown can also close sockets. Production reset cause remains unknown. |
| Reconnection | `services/tracker/src/services/relay-dispatcher.ts:18`, `services/tracker/src/services/relay-dispatcher.ts:31` | A replacement connection takes over the command binding. Close cleanup uses the connection ID. Two TCP sessions can overlap, so connectivity and location receipt clocks must tolerate interleaving. |
| Wire protocol | `services/tracker/src/protocols/gt06/parser.ts:1`, `services/tracker/src/protocols/gt06/decoder.ts:2` | The short frame uses the declared length, CRC-16/X25, a big-endian serial and CR/LF. BCD login removes a leading padding zero. Locations decode unsigned big-endian coordinates divided by 1,800,000, hemisphere and fix bits from course/status, and speed from byte 15 of the body. Ordinary 0x12 has no decoded ACC. The GPS validity bit and coordinates are checked separately when choosing a displayed position. |
| ACKs | `services/tracker/src/transport/control-ack.ts:13`, `services/tracker/src/transport/tcp-session.ts:76`, `services/tracker/src/config/env.ts:20` | Login, heartbeat and 0x16 control ACKs can go out before registration/persistence. ACK echoes the serial. Optional 0x12 ACK defaults off; the actual production value and firmware expectation are unverified. A control ACK does not prove a location was stored. |
| Alarm variants | `services/tracker/src/protocols/gt06/decoder.ts:2`, `services/tracker/src/protocols/w15/decoder.ts:14` | GT06 recognizes alarm 0x16. GT06 does not decode 0x26, and W15 treats 0x26 as opaque. No capture from either named tracker identifies an incoming 0x26. |
| GPS clock | `services/tracker/src/protocols/gt06/parser.ts:3`, `services/tracker/src/protocols/gt06/timestamp.ts:6`, `services/tracker/src/transport/tcp-session.ts:82` | Calendar bytes are interpreted as UTC. The existing 1024-week correction is applied only near a supported receipt window. Impossible calendar fields now return a missing timestamp. Logged timestamp bytes, correction, queue time and persistence time support checking the production clock. |
| Identity and persistence | `services/tracker/src/db/device-protocol-resolver.ts:2`, `services/tracker/src/db/repository.ts:3`, `database/migrations/001_initial.sql:66` | Login uses active, non-deleted registered IMEI identity. SIM is descriptive. The database permits one open assignment per device and multiple devices per vehicle. Saving now checks the assignment window at receipt and prevents a pre-assignment GPS time from being attached to a new vehicle. Receptions stay in history; repeated identical frames can produce repeated rows. |
| Live publication | `services/tracker/src/transport/tcp-session.ts:80`, `services/tracker/src/services/live-telemetry-queue.ts:17`, `services/api/src/server.ts:21`, `services/api/src/realtime/socket-server.ts:34` | Location commits precede best-effort HTTP delivery and authorized Socket.IO emission. A full publish queue can skip a live event while the saved location remains readable through REST. |
| Dashboard | `services/api/src/modules/dashboard/repository.ts:33`, `services/api/src/modules/vehicles/activity.ts:6`, `apps/web/src/pages/DashboardPage.tsx:38` | The dashboard selects the most recently heard currently assigned device. If two devices are active, a heartbeat can change which device is selected. Mixing their coordinates would hide the assignment conflict. Within the selected assignment, usable fixes now sort by tracker time, then receipt time. Socket events carry camel-case timestamps while REST rows use snake case; the dashboard now reconciles them and rejects older fixes and mismatched device IDs. |
| Packet Health | `services/api/src/modules/vehicles/diagnostics.ts:17`, `apps/web/src/pages/DeviceDiagnosticsPage.tsx:27` | Prior GPS lookup included invalid and previous-assignment points. The original delay measured age at receipt and never increased afterwards. The new view distinguishes the current assignment's last valid fix, latest stored location, fix status and packet cadence. Expected interval is a server setting, not a device configuration readback. |

The SQL write times supplied for December 26 were 4–11 ms, while the reported fix ages were thousands of seconds. For those examples, the insert itself cannot account for the lag. The growing lag and paired arrivals are consistent with buffered transmission; they do not determine where buffering occurred. A stopped heartbeat can legitimately coexist with unknown GPS. A ten-second GPS cadence with ignition off requires a timed test of the physical firmware.

## Production evidence to collect first

On the physical unit, record the label IMEI, current firmware identifier, time zone setting and time of the test. Compare its login identity with both device rows below. A SIM or vehicle name alone cannot identify the sender. Record one stationary interval with ignition on and one with ignition off, with the vehicle safely parked and sky visible. Use at least five minutes per interval. Keep all times in UTC.

**Windows PowerShell** opens the VPS session.

```powershell
ssh root@72.62.196.44
```

**VPS SSH terminal** shows the deployed revision and relevant tracker events. The filter includes the two IMEIs. Also follow the connection ID from the matching login because persistence lines carry the device UUID and connection ID.

```bash
cd /opt/RI
git rev-parse HEAD
pm2 describe fleet-tracker | grep -E 'script path|exec cwd|uptime|status'
pm2 logs fleet-tracker --lines 2000 --nostream | grep -E '350644270250948|864943046902967|location persisted|tracker frame rejected|frame quarantined|socket error|idle timeout'
```

**Production PostgreSQL session**. Run the following on the database actually used by fleet-tracker and fleet-api. The assignment query includes retired devices and other devices assigned to this vehicle. The second query includes unassigned receptions for the two named devices. Keep coordinates and SIM details private.

```sql
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT d.id, d.imei, d.identity_value AS login_identity, d.protocol,
       d.active, d.deleted_at, d.sim_number, d.last_seen_at,
       v.vehicle_number, a.assigned_at, a.unassigned_at
FROM devices d
LEFT JOIN vehicle_device_assignments a ON a.device_id=d.id
LEFT JOIN vehicles v ON v.id=a.vehicle_id
WHERE d.imei IN ('350644270250948','864943046902967')
   OR d.identity_value IN ('350644270250948','864943046902967')
   OR v.vehicle_number='HY12AY1010'
ORDER BY d.id, a.assigned_at DESC;

SELECT d.imei, p.*
FROM devices d
CROSS JOIN LATERAL (
  SELECT v.vehicle_number, l.tracker_timestamp, l.server_received_at,
         round(extract(epoch FROM l.server_received_at-l.tracker_timestamp)) AS upload_delay_s,
         l.gps_valid, l.satellites, l.latitude, l.longitude, l.ignition,
         l.metadata->'gpsTimestampCorrection' AS clock_correction
  FROM locations l LEFT JOIN vehicles v ON v.id=l.vehicle_id
  WHERE l.device_id=d.id ORDER BY l.server_received_at DESC,l.id DESC LIMIT 30
) p
WHERE d.imei IN ('350644270250948','864943046902967')
   OR d.identity_value IN ('350644270250948','864943046902967')
ORDER BY d.imei,p.server_received_at DESC;
ROLLBACK;
```

For the matching connection, compare packet type and serial, six raw timestamp bytes, parsed gpsTime, receivedAt, queuedMs and persistMs. Short queue/persistence times alongside growing GPS age place the delay before local processing or in the device clock. Comparing the raw time with an independently timed movement distinguishes a clock offset from buffered fixes. An ECONNRESET identifies a reset observed on the socket. It does not identify the party or mechanism that caused it. For a rejected 0x26, obtain the exact frame and the manufacturer's packet layout and ACK requirements for that firmware before changing the decoder. Existing GT06 fixtures exercise another IMEI.

## Rollout after approval

Prepare a reviewed commit containing only the tracker, diagnostics and dashboard fixes. The original working tree had other pending changes, including an unrelated migration. Record the currently deployed VPS commit and Vercel deployment. This patch needs no migration. As some installations run compiled JavaScript, confirm each PM2 script path before rollout.

**Windows PowerShell** validates the approved revision locally.

```powershell
Set-Location D:\RI
.\scripts\pnpm.ps1 --filter @fleet/tracker test
.\scripts\pnpm.ps1 --filter @fleet/api typecheck
.\scripts\pnpm.ps1 --filter @fleet/web build
```

**VPS SSH terminal**. Run only after approval, with the reviewed commit published to the remote and the VPS checkout clean. Fast-forward only and stop on a build failure. Restarting the tracker disconnects active sockets, so use an agreed maintenance window.

```bash
cd /opt/RI
(
  set -eu
  test -z "$(git status --porcelain)"
  read -rp "Approved commit SHA: " release
  test -n "$release"
  git fetch origin
  previous=$(git rev-parse HEAD)
  echo "Record rollback revision: $previous"
  git merge-base --is-ancestor "$previous" "$release"
  git merge --ff-only "$release"
  pnpm --filter @fleet/api build
  pnpm --filter @fleet/tracker build
  pm2 restart fleet-api
  curl -fsS https://api.rigps.tech/health/ready
  pm2 restart fleet-tracker
  ss -ltn 'sport = :5001'
)
```

Promote the same reviewed web revision through the existing Vercel project. Verify API readiness, port 5001, device login, a persisted valid point for the verified IMEI, Packet Health and dashboard timestamps. For rollback, redeploy the recorded previous backend revision through the same build and PM2 steps and promote the previous Vercel deployment. Retain telemetry received during either release.
