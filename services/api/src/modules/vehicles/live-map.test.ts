import {it,expect} from 'vitest';
import {livePath} from './live-map.js';
import {mobileDailyRows,type MobilePoint} from '../reports/mobile-calculations.js';
const p=(id:string,latitude:number,extra:Partial<MobilePoint>={}):MobilePoint=>({id,vehicle_id:'fixture-vehicle',device_id:'fixture-device',tracker_timestamp:'2026-10-01T00:00:00Z',server_received_at:'2026-10-01T00:00:00Z',latitude,longitude:76,gps_valid:true,ignition:null,ac:null,speed:20,has_distance_pair:true,segment_distance_km:.1,...extra});
it('uses only recorded connected coordinates and breaks rejected jumps, invalid GPS and device switches',()=>{
 const result=livePath([p('a',28,{has_distance_pair:false}),p('b',28.001),p('c',29,{segment_distance_km:0}),p('d',29.001),p('e',29.002,{gps_valid:false}),p('f',30),p('g',30.001),p('h',30.001,{device_id:'replacement'}),p('i',30.002,{device_id:'replacement'})]);
 expect(result).toEqual([[{latitude:28,longitude:76},{latitude:28.001,longitude:76}],[{latitude:29,longitude:76},{latitude:29.001,longitude:76}],[{latitude:30,longitude:76},{latitude:30.001,longitude:76}],[{latitude:30.001,longitude:76},{latitude:30.002,longitude:76}]]);
});
it('never creates a path from no history, a single fix or zero-coordinate placeholders',()=>{expect(livePath([])).toEqual([]);expect(livePath([p('a',28)])).toEqual([]);expect(livePath([p('a',0,{longitude:0}),p('b',28)])).toEqual([])});
it('reports measured daily durations through gaps without altering completed report semantics',()=>{
 const start=Date.parse('2026-10-01T01:00:00Z');
 const fix=(id:string,seconds:number,speed:number,ignition:boolean|null)=>{
  const time=new Date(start+seconds*1000).toISOString();
  return p(id,28,{tracker_timestamp:time,server_received_at:time,speed,ignition,segment_distance_km:0,has_distance_pair:seconds>0});
 };
 const history=[fix('a',0,0,true),fix('b',30,30,null),fix('c',60,0,false),fix('d',90,0,null),fix('e',900,0,null)];
 const [live]=mobileDailyRows(history,'Asia/Kolkata',5,90,1800,'observed');
 expect(live).toMatchObject({km:0,runningSeconds:30,idleSeconds:30,stoppedSeconds:30,avgSpeed:6,maxSpeed:30});
 expect(mobileDailyRows(history,'Asia/Kolkata',5,90,1800)[0]).toMatchObject({idleSeconds:null,stoppedSeconds:null});
 expect(mobileDailyRows([fix('a',0,0,null),fix('b',30,0,null)],'Asia/Kolkata',5,90,1800,'observed')[0]).toMatchObject({km:0,runningSeconds:0,idleSeconds:null,stoppedSeconds:null,maxSpeed:0});
 expect(mobileDailyRows([fix('a',0,0,false),fix('b',900,20,null),fix('c',930,20,null)],'Asia/Kolkata',5,90,1800,'observed')[0]).toMatchObject({runningSeconds:30,idleSeconds:null,stoppedSeconds:null});
});
