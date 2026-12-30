import {query} from '../../db/pool.js';
/** Same segment rules as the daily metrics: valid fixes only, never across devices, no teleport jumps. */
const distanceSince=`
  SELECT COALESCE(SUM(CASE WHEN elapsed_seconds>0
      AND segment_metres<=elapsed_seconds*(200.0/3.6)
      AND (segment_metres>=10 OR speed>$3 OR previous_speed>$3)
      THEN segment_metres ELSE 0 END)/1000.0,0) AS km
  FROM (
    SELECT ordered.*,ST_Distance(previous_position,position) AS segment_metres,
      EXTRACT(EPOCH FROM (observed_at-previous_at)) AS elapsed_seconds
    FROM (
      SELECT valid.*,lag(position) OVER route AS previous_position,lag(observed_at) OVER route AS previous_at,lag(speed) OVER route AS previous_speed
      FROM (
        SELECT l.id,l.device_id,l.position,l.speed,l.server_received_at,COALESCE(l.tracker_timestamp,l.server_received_at) AS observed_at
        FROM locations l WHERE l.vehicle_id=$1 AND l.gps_valid=true AND l.position IS NOT NULL
          AND l.latitude BETWEEN -90 AND 90 AND l.longitude BETWEEN -180 AND 180 AND NOT (l.latitude=0 AND l.longitude=0)
          AND COALESCE(l.tracker_timestamp,l.server_received_at)>=$2
      ) valid WINDOW route AS (PARTITION BY device_id ORDER BY observed_at,server_received_at,id)
    ) ordered
  ) measured`;
const cache=new Map<string,{at:number;km:number}>();
/** Odometer reading plus distance travelled since it was entered; null when no reading exists. Cached 30 s per vehicle. */
export async function totalOdometerKm(vehicleId:string,movementThresholdKph:number,now=Date.now()):Promise<number|null>{
  try{
    const reading=(await query<{odometer:string|null;odometer_set_at:Date}>('SELECT odometer,odometer_set_at FROM vehicles WHERE id=$1',[vehicleId])).rows[0];
    const base=reading?.odometer==null?NaN:Number(reading.odometer);
    if(!reading||!Number.isFinite(base)||base<0)return null;
    const key=`${vehicleId}:${+new Date(reading.odometer_set_at)}`,hit=cache.get(key);
    if(hit&&now-hit.at<30_000)return base+hit.km;
    const km=Number((await query<{km:string}>(distanceSince,[vehicleId,reading.odometer_set_at,movementThresholdKph])).rows[0]?.km??0)||0;
    cache.set(key,{at:now,km});if(cache.size>2000)cache.clear();
    return base+km;
  }catch{return null;}
}