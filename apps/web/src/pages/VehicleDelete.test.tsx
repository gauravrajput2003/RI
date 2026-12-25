import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {VehiclePage} from './VehiclePage';

const mocks=vi.hoisted(()=>({get:vi.fn(),post:vi.fn(),put:vi.fn(),delete:vi.fn(),allowed:[] as string[],fail:false}));
vi.mock('../services/api/client',()=>({api:mocks,errorMessage:(error:unknown)=>error instanceof Error?error.message:'API error'}));
vi.mock('../lib/auth',()=>({claims:()=>({id:'actor',role:'ADMIN'})}));
vi.mock('../lib/permissions',()=>({usePermissions:()=>({role:'ADMIN',ready:true,hasPermission:(key:string)=>mocks.allowed.includes(key)})}));

const row={id:'vehicle-1',vehicle_number:'TEST-001',vehicle_type:'Truck',mileage:100,overspeed_limit:80,owner_id:'client-1',coins:1,billing_start:null,billing_due:null,alias:'Test',remark:null,active:true,auto_renewal:false,door_configured:false,relay_configured:false,buzzer_configured:false,ignition_wiring:'UNKNOWN',ac_power_plus:false,parking_alarm_on_ignition:false,created_at:'2026-01-01',updated_at:'2026-01-01',client_name:'Client A',client_email:'client@test.local',client_username:'client.a',admin_id:'admin-1',admin_name:'Admin A',admin_email:'admin@test.local',admin_username:'admin.a',device_id:'device-1',imei:'864943046904302',protocol:'GT06',device_model:null,sim_number:null,sim_operator:null,sim_type:null,capabilities:{door:'SUPPORTED'},last_seen_at:null,speed:null,tracker_timestamp:null,server_received_at:null,fleet_status:'STOPPED'};
const counts=(all:number)=>({ALL:all,OVERSPEED:0,RUNNING:0,IDLE:0,STOPPED:all,UNREACHABLE:0,NEW:0,INACTIVE:0});
let deleted=false;
const renderPage=()=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><VehiclePage/></QueryClientProvider>);
beforeEach(()=>{
  vi.clearAllMocks();deleted=false;mocks.allowed=['vehicle.view','vehicle.edit','vehicle.delete','vehicle.add'];
  mocks.get.mockImplementation((url:string)=>url==='/fleet-vehicles'
    ?Promise.resolve({data:{data:deleted?[]:[row],counts:counts(deleted?0:1),pagination:{page:1,pageSize:25,total:deleted?0:1}}})
    :Promise.resolve({data:{data:[]}}));
});
afterEach(cleanup);

it('shows a red Delete button beside Edit in each row, only for users allowed to delete',async()=>{
  renderPage();await screen.findByText('TEST-001');
  const edit=screen.getByRole('button',{name:'Edit TEST-001'}),del=screen.getByRole('button',{name:'Delete TEST-001'});
  expect(del).toHaveClass('danger');expect(edit.parentElement).toBe(del.parentElement);
  cleanup();mocks.allowed=['vehicle.view','vehicle.edit'];renderPage();await screen.findByText('TEST-001');
  expect(screen.getByRole('button',{name:'Edit TEST-001'})).toBeInTheDocument();expect(screen.queryByRole('button',{name:'Delete TEST-001'})).not.toBeInTheDocument();
  cleanup();mocks.allowed=['vehicle.view','vehicle.delete'];renderPage();await screen.findByText('TEST-001');
  expect(screen.queryByRole('button',{name:'Edit TEST-001'})).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'Delete TEST-001'})).toBeInTheDocument();
});

it('confirms with the vehicle number and IMEI, and Cancel sends nothing',async()=>{
  renderPage();await screen.findByText('TEST-001');
  fireEvent.click(screen.getByRole('button',{name:'Delete TEST-001'}));
  const dialog=await screen.findByRole('dialog');
  expect(within(dialog).getByText('TEST-001')).toBeInTheDocument();expect(within(dialog).getByText('864943046904302')).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button',{name:'Cancel'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(mocks.delete).not.toHaveBeenCalled();
});

it('shows a loader and disables both buttons while deleting, then closes, toasts and refreshes the table and counts',async()=>{
  let finish!:()=>void;
  mocks.delete.mockImplementation(()=>new Promise(resolve=>{finish=()=>{deleted=true;resolve({data:{success:true}})}}));
  renderPage();await screen.findByText('TEST-001');
  expect(screen.getByText('All').closest('button')).toHaveTextContent('1');
  fireEvent.click(screen.getByRole('button',{name:'Delete TEST-001'}));
  const dialog=await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button',{name:'Delete'}));
  await waitFor(()=>expect(mocks.delete).toHaveBeenCalledWith('/fleet-vehicles/vehicle-1'));
  const busy=await within(dialog).findByRole('button',{name:/Deleting/});
  expect(busy).toBeDisabled();expect(within(dialog).getByRole('button',{name:'Cancel'})).toBeDisabled();
  expect(dialog.querySelector('.spin')).not.toBeNull();
  finish();
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(await screen.findByRole('status')).toHaveTextContent('Vehicle TEST-001 deleted.');
  expect(await screen.findByText('No vehicles found')).toBeInTheDocument();
  expect(screen.getByText('All').closest('button')).toHaveTextContent('0');
});

it('keeps the dialog open and shows the error when the delete fails, and allows a retry',async()=>{
  mocks.delete.mockRejectedValueOnce(new Error('Vehicle not found'));
  renderPage();await screen.findByText('TEST-001');
  fireEvent.click(screen.getByRole('button',{name:'Delete TEST-001'}));
  const dialog=await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button',{name:'Delete'}));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Vehicle not found');
  expect(within(dialog).getByRole('button',{name:'Delete'})).toBeEnabled();expect(within(dialog).getByRole('button',{name:'Cancel'})).toBeEnabled();
  expect(screen.queryByText(/Vehicle TEST-001 deleted/)).not.toBeInTheDocument();
  mocks.delete.mockImplementation(async()=>{deleted=true;return {data:{success:true}}});
  fireEvent.click(within(dialog).getByRole('button',{name:'Delete'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(await screen.findByRole('status')).toHaveTextContent('Vehicle TEST-001 deleted.');
});
