import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {Gt06Decoder} from '../src/protocols/gt06/decoder.js';
import {crc16X25,validGt06Frame} from '../src/protocols/gt06/parser.js';
import {terminalStatusFields,mergeHeartbeat,mergeCurrentLocation} from '../src/services/current-state.js';
const decoder=new Gt06Decoder();
const hex=(value:string)=>Buffer.from(value.replace(/\s+/g,''),'hex');
const fixture=(name:string)=>Buffer.from(readFileSync(new URL(`./fixtures/gt06/${name}.hex`,import.meta.url),'utf8').trim(),'hex');
function packet(type:number,body:Buffer){
  const frame=Buffer.concat([Buffer.from([0x78,0x78,body.length+5,type]),body,Buffer.from([0,5,0,0,0x0d,0x0a])]);
  frame.writeUInt16BE(crc16X25(frame.subarray(2,-4)),frame.length-4);return frame;
}
const alarm=(terminal:number,voltage:number,gsm:number,code=0)=>packet(0x16,Buffer.concat([fixture('location').subarray(4,22),Buffer.from([9,1,0xcc,0,0,1,0,0,1,terminal,voltage,gsm,code,2])]));
describe('GT06 heartbeat 0x13 (vendor vector)',()=>{
  const vector=hex('78 78 0A 13 44 01 04 00 01 00 05 08 45 0D 0A');
  it('is a valid frame whose length byte (0x0A) is not hardcoded',()=>{expect(vector.length).toBe(15);expect(validGt06Frame(vector)).toBe(true);});
  it('terminalInfo 0x44: charge ON, ACC low, GPS on; voltage 1, gsm 4',()=>{
    const decoded=decoder.decode(vector,new Date());
    expect(decoded.type).toBe('heartbeat');
    expect(decoded.metadata).toMatchObject({terminalInfo:0x44,charging:true,ignition:false,gpsPositioned:true,voltageLevel:1,gsmSignal:4});
    expect(terminalStatusFields(decoded.metadata!)).toEqual({charging:true,voltageLevel:1,gpsOn:true,relayCut:false});
  });
  it('replies with the same protocol number, echoed serial 0x0005 and a valid CRC-ITU',()=>{
    const ack=Buffer.from(decoder.decode(vector,new Date()).acknowledgement!);
    expect(ack.subarray(0,4)).toEqual(Buffer.from([0x78,0x78,0x05,0x13]));expect(ack.readUInt16BE(4)).toBe(5);
    expect(validGt06Frame(ack)).toBe(true);
  });
  it('terminalInfo 0x4B: charge OFF, ACC high',()=>{
    const decoded=decoder.decode(packet(0x13,Buffer.from([0x4b,4,3,0,1])),new Date());
    expect(decoded.metadata).toMatchObject({charging:false,ignition:true,gpsPositioned:true,voltageLevel:4,gsmSignal:3});
    expect(terminalStatusFields(decoded.metadata!).charging).toBe(false);
  });
  it('relay-cut bit 7 and gsm 0 are reported as such',()=>{
    const decoded=decoder.decode(packet(0x13,Buffer.from([0xc4,0,0,0,1])),new Date());
    expect(terminalStatusFields(decoded.metadata!)).toEqual({charging:true,voltageLevel:0,gpsOn:true,relayCut:true});
    expect(decoded.metadata?.gsmSignal).toBe(0);
  });
});
describe('GT06 alarm 0x16 status block',()=>{
  it('distinguishes an external power failure from a low battery or relay cut',()=>{
    expect(decoder.decode(alarm(0x50,4,4,0),new Date()).location?.metadata).toMatchObject({powerFailure:true});
    expect(decoder.decode(alarm(0x40,4,4,0x02),new Date()).location?.metadata).toMatchObject({powerFailure:true,externalPower:false});
    expect(decoder.decode(alarm(0xc4,1,4,0x0e),new Date()).location?.metadata).toMatchObject({powerFailure:false,externalPower:true});
  });
  it('vendor tail terminalInfo=0x65 voltage=6 gsm=4',()=>{
    const {location}=decoder.decode(alarm(0x65,6,4),new Date());
    expect(location?.gsmSignal).toBe(4);
    expect(location?.metadata.terminal).toEqual({terminalInfo:0x65,charging:true,acc:false,gpsOn:true,relayCut:false,voltageLevel:6,gsmSignal:4});
    expect(location?.metadata.cell).toEqual({mcc:460,mnc:0,lac:1,cellId:1});
  });
  it('0x4B-style alarm: charge OFF; out-of-range gsm/voltage become null',()=>{
    const {location}=decoder.decode(alarm(0x4b,9,7),new Date());
    expect(location?.metadata.terminal).toMatchObject({charging:false,acc:true,voltageLevel:null,gsmSignal:null});
    expect(location?.gsmSignal).toBeNull();
  });
  it('0x12 carries no status: nothing is invented',()=>{
    const {location}=decoder.decode(fixture('location'),new Date());
    expect(location?.gsmSignal).toBeNull();expect(location?.metadata.terminal).toBeUndefined();
  });
});
describe('persistence merge',()=>{
  const client=()=>({query:vi.fn(async()=>({rows:[{state:'ONLINE'}]}))});
  it('heartbeat writes charge/voltage/gps/relay and gsm; missing fields stay null (COALESCE keeps old values)',async()=>{
    const db=client();await mergeHeartbeat(db as never,'imei',new Date(),decoder.decode(hex('78 78 0A 13 44 01 04 00 01 00 05 08 45 0D 0A'),new Date()).metadata!);
    const [sql,values]=db.query.mock.calls[1] as unknown as [string,unknown[]];
    expect(sql).toContain('current_charging=COALESCE(EXCLUDED.current_charging');
    expect(values.slice(6)).toEqual([4,true,1,true,false]);
    const empty=client();await mergeHeartbeat(empty as never,'imei',new Date(),{});
    expect((empty.query.mock.calls[1] as unknown as [string,unknown[]])[1].slice(7)).toEqual([null,null,null,null]);
  });
  it('a 0x12 location never writes terminal status; an alarm 0x16 does',async()=>{
    const base=decoder.decode(fixture('location'),new Date()).location!;
    const fresh=(location:typeof base)=>({...location,serverReceivedAt:new Date(),trackerTimestamp:new Date()});
    const plain=client();await mergeCurrentLocation(plain as never,'d',fresh(base),null);
    expect(plain.query).toHaveBeenCalledTimes(1);
    expect(String((plain.query.mock.calls as unknown as unknown[][])[0][0])).not.toContain('current_charging');
    const withStatus=client();await mergeCurrentLocation(withStatus as never,'d',fresh(decoder.decode(alarm(0x44,5,3),new Date()).location!),null);
    expect(withStatus.query).toHaveBeenCalledTimes(2);
    expect((withStatus.query.mock.calls as unknown as unknown[][])[1][1]).toEqual(expect.arrayContaining([true,5]));
  });
});
