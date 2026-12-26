import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DeviceDiagnosticsPage} from './DeviceDiagnosticsPage';
const mocks=vi.hoisted(()=>({get:vi.fn(),role:'SUPER_ADMIN',allowed:false}));
vi.mock('../lib/auth',()=>({claims:()=>({id:'actor',role:mocks.role})}));
vi.mock('../services/api/client',()=>({api:{get:mocks.get},errorMessage:()=> 'request failed'}));
beforeEach(()=>{
  mocks.role='SUPER_ADMIN';mocks.allowed=false;mocks.get.mockReset();
  mocks.get.mockImplementation(async(path:string)=>path==='/account-summary'?{data:{data:{can_view_packet_health:mocks.allowed}}}:{data:{data:[{id:'device',imei:'GPS-12345',sim_number:'9876543210',vehicle_number:'DEEP-01',client_name:'Client B',admin_name:'Admin B',packet_health:'on-time',seconds_since_last_packet:5,expected_packet_interval_seconds:10,last_seen_at:'2026-09-17T12:00:00Z'}],pagination:{page:1,pageSize:25,total:1}}});
});
afterEach(cleanup);
function show(health=false){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><DeviceDiagnosticsPage health={health}/></QueryClientProvider>)}
it.each(['DEEP-01','GPS-12345','9876543210'])('uses one lookup search box for %s',async search=>{
  show();expect(await screen.findByText('GPS-12345')).toBeVisible();expect(screen.getByText('Admin B')).toBeVisible();
  fireEvent.change(screen.getByRole('textbox',{name:'Search devices'}),{target:{value:search}});
  await waitFor(()=>expect(mocks.get).toHaveBeenCalledWith('/web/device-lookup',{params:{search,page:1,pageSize:25}}));
});
it('packet health lists only IMEIs that have a vehicle; lookup still lists every device',async()=>{
  const device=(id:string,imei:string,vehicle:string|null)=>({id,imei,sim_number:'7878787878',vehicle_number:vehicle,client_name:'sera singh',admin_name:'abhishek',packet_health:'on-time',seconds_since_last_packet:5,expected_packet_interval_seconds:10,last_seen_at:'2026-09-17T12:00:00Z'});
  mocks.get.mockImplementation(async(path:string)=>path==='/account-summary'?{data:{data:{can_view_packet_health:true}}}:{data:{data:[device('a','350644270252068','HY12AY1010'),device('b','354778341976804',null),device('c','111111111111111','   ')],pagination:{page:1,pageSize:25,total:3}}});
  show(true);
  expect(await screen.findByText('350644270252068')).toBeVisible();
  expect(screen.getByText('HY12AY1010')).toBeVisible();
  expect(screen.queryByText('354778341976804')).not.toBeInTheDocument();expect(screen.queryByText('111111111111111')).not.toBeInTheDocument();
  expect(screen.queryByText('Unassigned',{selector:'td'})).not.toBeInTheDocument();
  cleanup();show(false);
  expect(await screen.findByText('354778341976804')).toBeVisible();expect(screen.getByText('111111111111111')).toBeVisible();
});
it('packet health shows an empty state when no listed tracker has a vehicle',async()=>{
  mocks.get.mockImplementation(async(path:string)=>path==='/account-summary'?{data:{data:{can_view_packet_health:true}}}:{data:{data:[{id:'x',imei:'354778341976804',sim_number:null,vehicle_number:null,packet_health:'silent',seconds_since_last_packet:null,expected_packet_interval_seconds:10,last_seen_at:null}],pagination:{page:1,pageSize:25,total:1}}});
  show(true);expect(await screen.findByText('No devices with a vehicle')).toBeVisible();expect(screen.queryByText('354778341976804')).not.toBeInTheDocument();
});
it('packet health shows the last GPS time and flags a tracker whose GPS data is delayed',async()=>{
  const base={sim_number:'7878787878',client_name:'sera singh',admin_name:'abhishek',packet_health:'on-time',seconds_since_last_packet:3,expected_packet_interval_seconds:10,last_seen_at:'2026-12-26T12:24:35Z'};
  mocks.get.mockImplementation(async(path:string)=>path==='/account-summary'?{data:{data:{can_view_packet_health:true}}}:{data:{data:[
    {...base,id:'a',imei:'350644270250948',vehicle_number:'HY12AY1010',last_gps_at:'2026-12-26T10:21:29Z',gps_data_delay_seconds:7384,gps_data_delayed:true},
    {...base,id:'b',imei:'111111111111111',vehicle_number:'LIVE-01',last_gps_at:'2026-12-26T12:24:30Z',gps_data_delay_seconds:3,gps_data_delayed:false},
    {...base,id:'c',imei:'222222222222222',vehicle_number:'NEW-01',last_gps_at:null,gps_data_delay_seconds:null,gps_data_delayed:false},
  ],pagination:{page:1,pageSize:25,total:3}}});
  show(true);
  expect(await screen.findByText('Delayed 2 h 3 min')).toBeVisible();
  expect(screen.getByRole('columnheader',{name:/Last GPS Time/})).toBeVisible();expect(screen.getByRole('columnheader',{name:/GPS Data Delay/})).toBeVisible();
  expect(screen.getByText('On time')).toBeVisible();expect(screen.getAllByText('No GPS data yet')).toHaveLength(2);
});
it('does not request packet health when admin permission is disabled',async()=>{
  mocks.role='ADMIN';show(true);expect(await screen.findByText('Access unavailable')).toBeVisible();
  expect(mocks.get.mock.calls.some(call=>call[0]==='/web/packet-health')).toBe(false);
});
it('shows packet-health diagnostics when the admin has permission',async()=>{
  mocks.role='ADMIN';mocks.allowed=true;show(true);expect(await screen.findByText('on-time')).toBeVisible();
  expect(screen.getByRole('columnheader',{name:'Expected Interval (seconds)'})).toBeVisible();
});
