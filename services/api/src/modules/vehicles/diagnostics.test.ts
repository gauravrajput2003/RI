import {describe,expect,it} from 'vitest';
import {DELAYED_GPS_SECONDS,gpsDataDelay,gpsStatus} from './diagnostics.js';

it('ages the last valid fix independently of packet arrival',()=>{
 const now=new Date('2026-12-26T12:00:00Z');
 expect(gpsStatus('2026-12-26T11:58:00Z',true,now)).toBe('Stale GPS');
 expect(gpsStatus(now,true,now)).toBe('Fresh GPS');
 expect(gpsStatus(now,false,now)).toBe('No GPS fix');
 expect(gpsStatus(null,null,now)).toBe('No stored location');
});

describe('gpsDataDelay',()=>{
  it('is based on server time minus the GPS time of the same point',()=>{
    expect(gpsDataDelay('2026-12-26T10:21:29Z','2026-12-26T12:24:33Z')).toEqual({gps_data_delay_seconds:7384,gps_data_delayed:true});
  });
  it('treats a few seconds of normal latency as on time',()=>{
    expect(gpsDataDelay('2026-12-26T12:00:00Z','2026-12-26T12:00:03Z')).toEqual({gps_data_delay_seconds:3,gps_data_delayed:false});
    expect(gpsDataDelay(new Date('2026-12-26T12:00:00Z'),new Date(+new Date('2026-12-26T12:00:00Z')+(DELAYED_GPS_SECONDS-1)*1000)).gps_data_delayed).toBe(false);
  });
  it('flags exactly the tracker rule threshold (2 minutes) as delayed',()=>{
    expect(gpsDataDelay('2026-12-26T12:00:00Z','2026-12-26T12:02:00Z')).toMatchObject({gps_data_delay_seconds:120,gps_data_delayed:true});
  });
  it('never reports a negative delay when the tracker clock is slightly ahead',()=>{
    expect(gpsDataDelay('2026-12-26T12:00:12Z','2026-12-26T12:00:00Z')).toEqual({gps_data_delay_seconds:0,gps_data_delayed:false});
  });
  it('reports no delay information when the device has no GPS point',()=>{
    expect(gpsDataDelay(null,null)).toEqual({gps_data_delay_seconds:null,gps_data_delayed:false});
    expect(gpsDataDelay(undefined,'2026-12-26T12:00:00Z')).toEqual({gps_data_delay_seconds:null,gps_data_delayed:false});
    expect(gpsDataDelay('not-a-date','2026-12-26T12:00:00Z').gps_data_delayed).toBe(false);
  });
});