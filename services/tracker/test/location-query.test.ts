import {EventEmitter} from 'node:events';
import type {Socket} from 'node:net';
import type {Pool} from 'pg';
import {expect,it,vi} from 'vitest';
import {TrackerSockets} from '../src/transport/tracker-sockets.js';
import {LocationQuery} from '../src/services/location-query.js';
import {validGt06Frame} from '../src/protocols/gt06/parser.js';

function fixture(){
 const bindings=new TrackerSockets();
 const write=vi.fn((_frame:Buffer,done:()=>void)=>{done();return true;});
 const transport=Object.assign(new EventEmitter(),{write,writable:true,bytesRead:100});
 const socket=transport as unknown as Socket;
 const request={imei:'123456789012345',vehicle:'TEST',password:'123456'};
 bindings.replace({imei:request.imei,deviceId:'id',connectionId:'active',protocol:'GT06',socket});
 const query=vi.fn(async()=>({rows:[{flag:42}]}));
 const diagnostic=new LocationQuery({query} as unknown as Pool,bindings,'instance');
 const run=(languageField?:boolean)=>diagnostic.run({...request,languageField},new AbortController().signal);
 return {diagnostic,query,write,run,transport};
}

it('sends a single PDF 0x80 query, correlates the reply and reports its original timestamp without coordinates',async()=>{
 const {diagnostic,write,run}=fixture();
 const result=run();
 await Promise.resolve();
 const frame=write.mock.calls[0][0];
 expect(validGt06Frame(frame)).toBe(true);
 expect(frame[3]).toBe(0x80);
 expect(frame.readUInt32BE(5)).toBe(42);
 expect(frame.subarray(9,-6).toString()).toBe('DWXX,123456#');
 const reply={serverFlag:42,text:'DWXX=Lat:N23d5.1708m,Lon:E114d23.6212m,Course:120,Speed:0;DateTime:08-09-12 14:52:36'};
 expect(diagnostic.receive('old',reply)).toBe(false);
 expect(diagnostic.receive('active',{...reply,serverFlag:43})).toBe(false);
 expect(diagnostic.receive('active',reply)).toBe(true);
 expect(await result).toContain('08-09-12 14:52:36');
 expect(await result).not.toContain('N23');
 expect(write).toHaveBeenCalledOnce();
});
it.each(['DWXX=Lat:,Lon:,Course:,Speed:,DateTime:-:.','DWXX=Command Error!'])('does not report a fix for %s',async text=>{
 const {diagnostic,run}=fixture();
 const result=run();
 await Promise.resolve();
 expect(diagnostic.receive('active',{serverFlag:42,text})).toBe(true);
 expect(await result).not.toContain('returned coordinates');
});
it('adds English bytes only on request and rejects an uncorrelated position',async()=>{
 vi.useFakeTimers();
 try{
  const {run,write,diagnostic}=fixture();
  const result=run(true);
  await Promise.resolve();
  const frame=write.mock.calls[0][0];
  expect(validGt06Frame(frame)).toBe(true);
  expect(frame.subarray(9,-8).toString()).toBe('DWXX,123456#');
  expect(frame.readUInt16BE(frame.length-8)).toBe(2);
  expect(frame[4]).toBe(16);
  expect(diagnostic.receive('active',{serverFlag:0,text:'DWXX=Lat:'})).toBe(false);
  await vi.advanceTimersByTimeAsync(21000);
  expect(await result).toContain('different server flag');
  expect(write).toHaveBeenCalledOnce();
 }finally{vi.useRealTimers();}
});
it('fails closed on assignment mismatch',async()=>{
 const {query,write,run}=fixture();
 query.mockResolvedValueOnce({rows:[]});
 expect(await run()).toContain('No query sent');
 expect(write).not.toHaveBeenCalled();
});
it('times out without retry or replay',async()=>{
 vi.useFakeTimers();
 try{
  const {run,write}=fixture();
  const result=run();
  await vi.advanceTimersByTimeAsync(21000);
  expect(await result).toContain('No matching');
  expect(await result).toContain('local_write=complete incoming_bytes=0');
  expect(write).toHaveBeenCalledOnce();
 }finally{vi.useRealTimers();}
});
it('reports only counts for this connection even when no command reply decodes',async()=>{
 vi.useFakeTimers();
 try{
  const {run,diagnostic,transport}=fixture();
  const result=run(true);
  await Promise.resolve();
  transport.bytesRead+=54;
  diagnostic.observeFrame('old',0x12);
  diagnostic.observeFrame('active',0x13);
  diagnostic.observeFrame('active',0x15);
  await vi.advanceTimersByTimeAsync(21000);
  expect(await result).toContain('format=english local_write=complete incoming_bytes=54');
  expect(await result).toContain('Complete frames: 0x13 x 1, 0x15 x 1');
  expect(await result).not.toContain('123456');
 }finally{vi.useRealTimers();}
});
