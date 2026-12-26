import {dataDelaySeconds,delayText} from '../../lib/format';

/** Shown only when the newest GPS point reached the server much later than it was recorded, so a stale position is not mistaken for live. */
export function DataDelayNote({vehicle}:{vehicle:{tracker_timestamp?:string|null;server_received_at?:string|null}}) {
  const seconds=dataDelaySeconds(vehicle);
  if(seconds==null)return null;
  return <small role="note" title="The tracker recorded this position this long before the server received it" style={{display:'block',color:'#b42318',fontWeight:700,fontSize:'.72rem',marginTop:2}}>Data delayed {delayText(seconds)}</small>;
}