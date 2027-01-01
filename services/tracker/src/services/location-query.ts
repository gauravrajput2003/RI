import {lstatSync} from 'node:fs';
import {createServer} from 'node:net';
import type {Pool} from 'pg';
import {encodeLocationQuery} from '../protocols/gt06/commands.js';
import type {TrackerSockets} from '../transport/tracker-sockets.js';

type Request = {vehicle:string; imei:string; password:string; languageField?:boolean};

// A command reply can describe an old fix. Never insert it as telemetry.
function summarize(text:string){
 if(/Command Error/i.test(text))return 'DWXX command error. Verify the model and device password.';
 const position=/^(?:DWXX\s*=\s*)?Lat:\s*([NS][^,]*),\s*Lon:\s*([EW][^,]*),/i.test(text);
 const time=/DateTime:\s*(\d{2,4}[-/]\d\d[-/]\d\d[ T]\d\d:\d\d:\d\d)/i.exec(text);
 if(!position||!time)return 'DWXX returned no usable time and position, or an unfamiliar reply format.';
 return `DWXX returned coordinates. Tracker DateTime: ${time[1]}. Server UTC: ${new Date().toISOString()}`;
}

export class LocationQuery {
 private pending?:{connection:string;flag:number;flagMismatch?:boolean;frames:Map<number,number>;finish:(message:string)=>void};
 private busy=false;

 constructor(private pool:Pool,private bindings:TrackerSockets,private instanceId:string){}

 async run({vehicle,imei,password,languageField=false}:Request,signal:AbortSignal){
  if(typeof languageField!=='boolean')return 'Invalid language field option.';
  if(this.busy)return 'Another location query is in progress.';
  if(typeof vehicle!=='string'||!vehicle||typeof imei!=='string'||!/^\d{15}$/.test(imei)||
     typeof password!=='string'||!/^\d{6}$/.test(password))return 'Invalid vehicle, IMEI or six-digit password.';
  const binding=this.bindings.get(imei);
  if(!binding||binding.protocol!=='GT06')return 'No live GT06 connection. No query sent.';
  this.busy=true;
  try{
   const {rows}=await this.pool.query(`
    SELECT nextval('relay_server_flag_seq') AS flag
    FROM vehicles v JOIN vehicle_device_assignments a ON a.vehicle_id=v.id AND a.unassigned_at IS NULL
    JOIN devices d ON d.id=a.device_id AND d.owner_id=v.owner_id
    JOIN tracker_connections c ON c.device_id=d.id
    WHERE v.vehicle_number=$1 AND v.active AND v.deleted_at IS NULL
      AND d.imei=$2 AND d.id=$3 AND d.active AND d.deleted_at IS NULL AND d.protocol='GT06'
      AND c.connection_id=$4 AND c.instance_id=$5 AND c.expires_at>now()
      AND NOT EXISTS (SELECT 1 FROM vehicle_relay_commands WHERE device_id=d.id AND status IN ('pending','sent'))
   `,[vehicle,imei,binding.deviceId,binding.connectionId,this.instanceId]);
   const {socket,connectionId}=binding;
   if(rows.length!==1||this.bindings.get(imei)!==binding||!socket.writable||socket.destroyed||signal.aborted)
    return 'Check current assignment, connection and pending relay requests. No query sent.';
   const flag=Number(rows[0].flag);
   const frame=encodeLocationQuery(password,flag,languageField);
   return await new Promise<string>(resolve=>{
    const startBytes=socket.bytesRead;
    const frames=new Map<number,number>();
    let writeStatus='pending';
    const disconnected=()=>finish('Connection closed before DWXX reply.');
    const timer=setTimeout(()=>finish(this.pending?.flagMismatch
     ? 'DWXX reply observed with a different server flag. Result ignored.'
     : 'No matching DWXX reply within 20 seconds.'),20000);
    const finish=(message:string)=>{
     if(this.pending?.flag!==flag)return;
     this.pending=undefined;
     clearTimeout(timer);
     socket.off('close',disconnected);
     signal.removeEventListener('abort',disconnected);
     const types=Array.from(frames,([type,count])=>'0x'+type.toString(16).padStart(2,'0')+' x '+count);
     resolve([message,`DWXX format=${languageField?'english':'pdf'} local_write=${writeStatus} incoming_bytes=${socket.bytesRead-startBytes}`,
      'Complete frames: '+(types.join(', ')||'none')].join('\n'));
    };
    this.pending={connection:connectionId,flag,frames,finish};
    socket.once('close',disconnected);
    signal.addEventListener('abort',disconnected,{once:true});
    const failed=()=>{writeStatus='failed';finish('DWXX write failed.');};
    try{socket.write(frame,error=>{if(error)failed();else writeStatus='complete';});}
    catch{failed();}
   });
  }finally{this.busy=false;}
 }

 // Observe frame types before decoding so rejected and queued frames count too.
 observeFrame(connection:string,type:number){
  if(this.pending?.connection!==connection)return;
  const {frames}=this.pending;
  frames.set(type,(frames.get(type)??0)+1);
 }

 receive(connection:string,reply:{serverFlag:number;text:string}){
  if(this.pending?.connection!==connection)return false;
  if(this.pending.flag!==reply.serverFlag){
   if(/^(?:DWXX|Lat:)/i.test(reply.text))this.pending.flagMismatch=true;
   return false;
  }
  this.pending.finish(summarize(reply.text));
  return true;
 }
}

// Opt-in operator diagnostic. Only the tracker OS user may access this socket.
export function startLocationDiagnostic(query:LocationQuery,onError:(error:Error)=>void){
 if(process.platform!=='linux')return;
 const directory='/run/ri-dwxx';
 try{
  const stat=lstatSync(directory,{throwIfNoEntry:false});
  if(!stat)return;
  if(!stat.isDirectory()||stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o700)
   throw new Error('DWXX requires a private directory owned by the tracker user');
  const server=createServer(socket=>{
   const controller=new AbortController();
   socket.on('error',()=>socket.destroy());
   socket.once('close',()=>controller.abort());
   socket.setTimeout(25000,()=>socket.destroy());
   let input='';
   socket.setEncoding('utf8');
   socket.on('data',function read(chunk){
    input+=chunk;
    if(input.length>512)return socket.destroy();
    if(!input.includes('\n'))return;
    socket.off('data',read);
    try{
     const request=JSON.parse(input);
     input='';
     void query.run(request,controller.signal).then(result=>socket.end(result+'\n'))
      .catch(()=>socket.end('Location diagnostic failed.\n'));
    }catch{socket.destroy();}
   });
  });
  server.on('error',onError);
  server.listen(`${directory}/${process.pid}.sock`);
  return server;
 }catch(error){onError(error as Error);}
}
