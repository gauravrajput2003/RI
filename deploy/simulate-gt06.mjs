#!/usr/bin/env node
// Simulates a GT06/Concox GPS tracker for testing: login -> heartbeat -> moving location packets.
// The IMEI must already be registered through "Add Vehicle" (Device IMEI, protocol GT06).
//
//   node deploy/simulate-gt06.mjs --host gps.example.com --port 5001 --imei 123456789012345 \
//        --lat 28.8678 --lon 76.5943 --points 12 --interval 5 --speed 30
import net from 'node:net';
import {pathToFileURL} from 'node:url';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };

const crc = (buf) => { let c = 0xffff; for (const b of buf) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0x8408 : c >>> 1; } return (c ^ 0xffff) & 0xffff; };
export function createFrames(imei) {
  let serial = 1;
  const frame = (type, content) => {
    const body = Buffer.concat([Buffer.from([content.length + 5, type]), content, Buffer.from([serial >> 8, serial & 255])]); serial = (serial + 1) & 0xffff;
    const sum = crc(body); return Buffer.concat([Buffer.from([0x78, 0x78]), body, Buffer.from([sum >> 8, sum & 255, 0x0d, 0x0a])]);
  };
  const bcdImei = Buffer.from(('0' + imei).match(/../g).map((pair) => parseInt(pair, 16)));
  return {
    login: () => frame(0x01, bcdImei),
    heartbeat: () => frame(0x13, Buffer.from([0x44, 0x04, 0x04, 0x00, 0x01])), // charging, GPS on, voltage 4, GSM 4
    location: (lat, lon, kmh, course, now = new Date()) => {
      const c = Buffer.alloc(26);
      c.set([now.getUTCFullYear() - 2000, now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()], 0);
      c[6] = 0xc9; // GPS info length 12, 9 satellites
      c.writeUInt32BE(Math.round(Math.abs(lat) * 60 * 30000), 7); c.writeUInt32BE(Math.round(Math.abs(lon) * 60 * 30000), 11);
      c[15] = Math.min(255, Math.round(kmh));
      c.writeUInt16BE(0x1000 | (lat >= 0 ? 0x0400 : 0) | (lon < 0 ? 0x0800 : 0) | (Math.round(course) & 0x03ff), 16); // bit12 = GPS fix valid
      c.writeUInt16BE(404, 18); c[20] = 96; c.writeUInt16BE(1620, 21); c.writeUIntBE(41271, 23, 3); // MCC/MNC/LAC/CellID (display only)
      return frame(0x12, c);
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const host = arg('host', '127.0.0.1'), port = Number(arg('port', 5001)), imei = arg('imei');
  const lat0 = Number(arg('lat', 28.8678)), lon0 = Number(arg('lon', 76.5943));
  const points = Number(arg('points', 12)), interval = Number(arg('interval', 5)) * 1000, speed = Number(arg('speed', 30));
  if (!/^\d{15}$/.test(imei ?? '')) { console.error('Usage: --imei <15 digits> [--host H --port P --lat --lon --points N --interval SEC --speed KMH]'); process.exit(2); }
  const frames = createFrames(imei);
  const hex = (b) => b.toString('hex').match(/../g).join(' ');
  const send = (label, buf) => { socket.write(buf); console.log(`-> ${label}: ${hex(buf)}`); };
  const socket = net.connect(port, host, () => { console.log(`connected to ${host}:${port}`); send('login', frames.login()); });
  socket.on('data', (d) => console.log(`<- server: ${hex(d)}`));
  socket.on('error', (e) => { console.error('socket error:', e.message); process.exit(1); });
  socket.on('close', () => { console.log('closed'); process.exit(0); });

  let step = 0;
  setTimeout(() => send('heartbeat', frames.heartbeat()), 1500);
  const timer = setInterval(() => {
    if (step >= points) { clearInterval(timer); setTimeout(() => socket.end(), 1500); return; }
    const lat = lat0 + step * 0.0004, lon = lon0 + step * 0.0003; // drift north-east
    send(`location ${step + 1}/${points} (${lat.toFixed(5)}, ${lon.toFixed(5)})`, frames.location(lat, lon, speed, 45)); step++;
  }, interval);
}
