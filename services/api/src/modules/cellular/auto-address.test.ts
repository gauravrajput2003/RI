import {beforeEach,describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({query:vi.fn(),enrich:vi.fn(),lookup:vi.fn(),geocode:vi.fn(),warn:vi.fn(),
  env:{ADDRESS_SOURCE:'auto',OPENCELLID_API_KEY:'k',GEOAPIFY_API_KEY:'k',GT06_CELL_RADIO:'GSM'} as Record<string,string>}));
vi.mock('../../db/pool.js',()=>({query:mocks.query}));
vi.mock('../../config/env.js',()=>({env:mocks.env}));
vi.mock('../../lib/logger.js',()=>({logger:{warn:mocks.warn}}));
// Stand-in for the cache/background GPS geocoder: resolves a fixed address for any row it is given.
vi.mock('../geocoding/service.js',()=>({enrichAddresses:mocks.enrich}));
vi.mock('../geocoding/provider.js',async original=>({...await original<typeof import('../geocoding/provider.js')>(),lookupAddress:mocks.geocode}));
vi.mock('./provider.js',async original=>({...await original<typeof import('./provider.js')>(),lookupCell:mocks.lookup}));
const cell={mcc:404,mnc:10,lac:100,cellId:200};
const fix={id:'v',latitude:28.8678,longitude:76.5943,gps_valid:true,current_gps_valid:true,tracker_timestamp:'2026-10-14T05:00:00Z',server_received_at:'2026-10-14T05:00:01Z',metadata:{cell},protocol:'GT06',address:null};
const noFix={id:'n',latitude:null,longitude:null,gps_valid:false,current_gps_valid:false,server_received_at:new Date().toISOString(),metadata:{cell},protocol:'GT06',address:null};
const hit={cell_key:'GSM:404:10:100:200',latitude:28.87,longitude:76.59,accuracy_m:1500,address:'Tower road',attribution:'OpenCellID',lookup_status:'resolved',resolved_at:new Date(),expires_at:new Date(Date.now()+86400000)};
beforeEach(()=>{vi.resetModules();vi.clearAllMocks();Object.assign(mocks.env,{ADDRESS_SOURCE:'auto',OPENCELLID_API_KEY:'k',GEOAPIFY_API_KEY:'k',GT06_CELL_RADIO:'GSM'});
  mocks.enrich.mockImplementation(async(rows:Record<string,unknown>[])=>rows.map(row=>row.gps_valid===true?{...row,address:'GPS road'}:row));
  mocks.query.mockResolvedValue({rows:[hit]});mocks.lookup.mockResolvedValue(null);});
const run=async(rows:Record<string,unknown>[],historical=false)=>(await import('./service.js')).displayedAddresses(rows,historical);
describe('ADDRESS_SOURCE=auto fallback chain',()=>{
  it('1. latest valid GPS fix: normal GPS address, no label, tower never consulted',async()=>{
    const [row]=await run([fix]);
    expect(row).toMatchObject({address:'GPS road',address_source:'gps',address_label:null,latitude:fix.latitude,longitude:fix.longitude});
    expect(mocks.query).not.toHaveBeenCalled();
  });
  it('2. newest packet has no fix but a valid fix exists: last known location with its timestamp',async()=>{
    const [row]=await run([{...fix,current_gps_valid:false}]);
    expect(row).toMatchObject({address:'GPS road',address_source:'last_known',address_label:'Last known location',address_at:'2026-10-14T05:00:00.000Z',latitude:fix.latitude,longitude:fix.longitude});
    expect(mocks.query).not.toHaveBeenCalled();
  });
  it('3. never had a valid fix: approximate cell-tower address, coordinates untouched',async()=>{
    const [row]=await run([noFix]);
    expect(row).toMatchObject({address:'Tower road',address_source:'cell',address_label:'Approx. (cell tower)',accuracy_m:1500,latitude:null,longitude:null});
    expect(row).not.toHaveProperty('tower_location');
  });
  it('3b. a stale cell observation is still used (labelled with its time) because no GPS exists',async()=>{
    const [row]=await run([{...noFix,server_received_at:'2020-01-01T00:00:00Z'}]);
    expect(row).toMatchObject({address_source:'cell',address_at:'2020-01-01T00:00:00.000Z'});
  });
  it('4. nothing available: address null and source unavailable (UI shows "Address unavailable")',async()=>{
    mocks.query.mockResolvedValue({rows:[{...hit,latitude:null,address:null,lookup_status:'not_found'}]});
    expect(await run([noFix])).toEqual([expect.objectContaining({address:null,address_source:'unavailable',address_label:null})]);
    expect((await run([{...noFix,metadata:{}}]))[0]).toMatchObject({address:null,address_source:'unavailable'});
    mocks.env.OPENCELLID_API_KEY='';expect((await run([noFix]))[0]).toMatchObject({address:null,address_source:'unavailable'});
    expect(mocks.lookup).not.toHaveBeenCalled();
  });
  it('a cache miss queues a background tower lookup and does not block the response',async()=>{
    mocks.query.mockResolvedValue({rows:[]});
    expect((await run([noFix]))[0]).toMatchObject({address:null,address_source:'unavailable'});
    await vi.waitFor(()=>expect(mocks.lookup).toHaveBeenCalledTimes(1));
  });
  it('keeps row order with mixed vehicles',async()=>{
    const result=await run([noFix,fix,{...fix,id:'w',current_gps_valid:false}]);
    expect(result.map(row=>row.address_source)).toEqual(['cell','gps','last_known']);
  });
  it('historical (playback/report) rows are not given live fallback labels',async()=>{
    expect((await run([{...fix,metadata:{address:'Stored'}}],true))[0]).toMatchObject({address:'Stored',address_source:'gps'});
  });
});
describe('auto fallback to the address where the vehicle last stopped',()=>{
  const old=(extra:Record<string,unknown>={})=>({vehicle_id:'v',address:'Stop road',attribution:'Geoapify',latitude:28.8678,longitude:76.5943,at:new Date('2026-10-14T04:00:00Z'),...extra});
  beforeEach(()=>{mocks.enrich.mockImplementation(async(rows:Record<string,unknown>[])=>rows);});
  it('a few metres of GPS drift at the same stop shows the stop address as a normal address (no flicker, no label)',async()=>{
    mocks.query.mockResolvedValue({rows:[old()]});
    const [row]=await run([{...fix,latitude:28.86785,longitude:76.59435}]);
    expect(row).toMatchObject({address:'Stop road',address_source:'gps',address_label:null,address_attribution:'Geoapify'});
    expect(String(mocks.query.mock.calls[0][0])).toContain("metadata ? 'address'");
  });
  it('a farther old address is shown as "Last known location" with that older time',async()=>{
    mocks.query.mockResolvedValue({rows:[old({latitude:28.9,longitude:76.7})]});
    const [row]=await run([fix]);
    expect(row).toMatchObject({address:'Stop road',address_source:'last_known',address_label:'Last known location',address_at:'2026-10-14T04:00:00.000Z'});
  });
  it('returns the stored address without using the old coordinates as the current position',async()=>{
    mocks.query.mockResolvedValue({rows:[old()]});
    const [row]=await run([{...noFix,id:'v'}]);
    expect(row).toMatchObject({address:'Stop road',address_source:'last_known',latitude:null,longitude:null});
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
  it('still reads as last known when the newest packet has no fix',async()=>{
    mocks.query.mockResolvedValue({rows:[old()]});
    expect(await run([{...fix,current_gps_valid:false}])).toEqual([expect.objectContaining({address:'Stop road',address_source:'last_known',address_label:'Last known location'})]);
  });
  it('without any stored address the row stays without one (pending lookup, no invented text)',async()=>{
    mocks.query.mockResolvedValue({rows:[]});
    expect((await run([fix]))[0]).toMatchObject({address:null,address_source:'gps'});
  });
  it('does not query when the address is already known, and survives a failing fallback query',async()=>{
    mocks.enrich.mockImplementation(async(rows:Record<string,unknown>[])=>rows.map(row=>({...row,address:'Known road'})));
    expect((await run([fix]))[0]).toMatchObject({address:'Known road'});expect(mocks.query).not.toHaveBeenCalled();
    mocks.enrich.mockImplementation(async(rows:Record<string,unknown>[])=>rows);mocks.query.mockRejectedValue(new Error('db down'));
    expect((await run([fix]))[0]).toMatchObject({address:null,address_source:'gps'});
  });
});
describe('legacy ADDRESS_SOURCE values still work',()=>{
  it('gps: GPS address only, no fallback',async()=>{
    mocks.env.ADDRESS_SOURCE='gps';
    expect((await run([noFix]))[0]).toMatchObject({address_source:'gps',address:null});expect(mocks.query).not.toHaveBeenCalled();
  });
  it('cell: tower address with the original "Cell area" wording',async()=>{
    mocks.env.ADDRESS_SOURCE='cell';
    expect((await run([{...fix,server_received_at:new Date().toISOString()}]))[0]).toMatchObject({address:'Cell area (approx.): Tower road',address_source:'cell'});
  });
});
