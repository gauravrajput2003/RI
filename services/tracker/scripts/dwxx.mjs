import {lstatSync,readFileSync} from 'node:fs';
import {createConnection} from 'node:net';

const [pid,vehicle,imei,option]=process.argv.slice(2);
if(process.argv.length>6||(option!==undefined&&option!=='--english')){
 console.error('Expected PID VEHICLE IMEI [--english]');
 process.exit(1);
}
const directory='/run/ri-dwxx';
const stat=lstatSync(directory,{throwIfNoEntry:false});
if(!stat?.isDirectory()||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o700||
   !/^[1-9]\d*$/.test(pid)||!vehicle||!/^\d{15}$/.test(imei)){
 console.error('Check fleet-tracker PID, private diagnostic directory, vehicle and IMEI.');
 process.exit(1);
}
const password=readFileSync(0,'utf8').trim();
if(!/^\d{6}$/.test(password)){
 console.error('A confirmed six-digit tracker password is required.');
 process.exit(1);
}
const socket=createConnection(`${directory}/${pid}.sock`,()=>{
 socket.write(JSON.stringify({vehicle,imei,password,languageField:option==='--english'})+'\n');
});
socket.setTimeout(26000,()=>socket.destroy(new Error('Timed out')));
socket.on('data',chunk=>process.stdout.write(chunk));
socket.on('error',error=>{
 console.error('Check the tracker process and diagnostic socket.',error.code??error.message);
 process.exitCode=1;
});
