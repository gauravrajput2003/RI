import net,{type Socket} from 'node:net';
import {readFileSync} from 'node:fs';
import {expect,it,vi} from 'vitest';
import type {Logger} from 'pino';
import {attachTrackerSocket} from '../src/transport/tcp-session.js';
import {protocolRegistry} from '../src/protocols/registry.js';
import {framingRegistry} from '../src/protocols/framing/framing-registry.js';
import {ack} from '../src/protocols/gt06/acknowledgements.js';
const fixture=(name:string)=>Buffer.from(readFileSync(new URL(`./fixtures/gt06/${name}.hex`,import.meta.url),'utf8').trim(),'hex');
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const until=async(check:()=>boolean)=>{const deadline=Date.now()+3000;while(!check()){if(Date.now()>deadline)throw new Error('Timed out waiting for TCP event');await wait(5);}};

/** Logs in (login ACK is always sent), then sends one 0x12 location while persistence is blocked. */
async function sendLocation(ackLocation:boolean|undefined){
  let releasePersist!:()=>void,peer:Socket|undefined;
  const persistWait=new Promise<null>(resolve=>{releasePersist=()=>resolve(null);});
  const commands={bind:vi.fn(async()=>{}),receive:vi.fn(async()=>false),unbind:vi.fn(async()=>{})};
  const persist=vi.fn(()=>persistWait),logger={info:()=>{},warn:()=>{}} as unknown as Logger;
  const server=net.createServer(socket=>{peer=socket;attachTrackerSocket(socket,{registry:protocolRegistry,framing:framingRegistry,resolver:{find:async()=>({id:'device',protocol:'GT06',identityType:'IMEI',identityValue:'864943046906604'})},commands,logger,timeoutMs:300000,persist,heartbeat:async()=>{},telemetry:{enqueue:()=>{}},ackLocation});});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const client=net.connect((server.address() as net.AddressInfo).port,'127.0.0.1');let received=Buffer.alloc(0);client.on('data',chunk=>{received=Buffer.concat([received,chunk]);});
  try{
    client.write(fixture('login'));await until(()=>received.length>=10);
    const loginAck=received.length;
    const location=fixture('location');client.write(location);await until(()=>persist.mock.calls.length===1);
    await wait(150);
    return {reply:received.subarray(loginAck),expected:ack(0x12,location.readUInt16BE(location.length-6)),persistBlocked:persist.mock.calls.length===1};
  }finally{releasePersist();client.destroy();peer?.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}

it('does not reply to a 0x12 location packet by default (GT06 spec)',async()=>{
  expect((await sendLocation(undefined)).reply.length).toBe(0);
  expect((await sendLocation(false)).reply.length).toBe(0);
});
it('with GT06_ACK_LOCATION it replies with protocol 0x12, the echoed serial and a valid CRC, before persistence finishes',async()=>{
  const result=await sendLocation(true);
  expect(result.persistBlocked).toBe(true);
  expect(result.reply.toString('hex')).toBe(result.expected.toString('hex'));
  expect(result.reply[3]).toBe(0x12);
});
