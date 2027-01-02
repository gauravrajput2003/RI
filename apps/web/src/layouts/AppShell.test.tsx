import '@testing-library/jest-dom/vitest';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {AppShell} from './AppShell';
import {PageFilterDrawer} from '../features/shell/PageFilterDrawer';
const mocks=vi.hoisted(()=>({role:'ADMIN',allowed:false,token:'',io:vi.fn()}));
vi.mock('../lib/permissions',()=>({usePermissions:()=>({role:mocks.role,ready:true,hasPermission:(key:string)=>key!=='packet_health.view'||mocks.role==='SUPER_ADMIN'||mocks.allowed})}));
vi.mock('../lib/auth',()=>({claims:()=>({id:'actor',role:mocks.role}),getTokens:()=>mocks.token?{accessToken:mocks.token}:null,setTokens:vi.fn()}));
beforeEach(()=>{mocks.role='ADMIN';mocks.allowed=false;mocks.token='';mocks.io.mockReset()});
vi.mock('socket.io-client',()=>({io:mocks.io}));
vi.mock('../services/api/client',()=>({api:{get:vi.fn(async(url:string)=>url==='/account-summary'?{data:{data:{name:'RI Operator',email:'operator@test.local',coins:12,can_view_packet_health:mocks.allowed}}}:{data:{data:[]}}),post:vi.fn()}}));
afterEach(()=>{cleanup();vi.unstubAllGlobals()});
it('toggles the Dashboard and Playback child navigation',()=>{
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/dashboard']}><Routes><Route element={<AppShell/>}><Route path="/dashboard" element={<><div>Dashboard page</div><PageFilterDrawer title="Client"><label>Client<input placeholder="Select Client"/></label></PageFilterDrawer></>}/></Route></Routes></MemoryRouter></QueryClientProvider>);
 for(const name of ['Coins','Enter fullscreen','Sign out','Page filters'])expect(screen.getByRole('button',{name})).toBeVisible();
 expect(screen.queryByLabelText('Client filters')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'Page filters'}));expect(screen.getByLabelText('Client filters')).toBeVisible();
 const toggle=screen.getByRole('button',{name:'Dashboard'});expect(toggle).toHaveAttribute('aria-expanded','true');expect(screen.getByRole('link',{name:'Playback'})).toBeVisible();fireEvent.click(toggle);expect(toggle).toHaveAttribute('aria-expanded','false');expect(screen.queryByRole('link',{name:'Playback'})).not.toBeInTheDocument();fireEvent.click(toggle);expect(screen.getByRole('link',{name:'Playback'})).toBeVisible();
});

it('hides packet-health navigation from an admin without permission',async()=>{
 render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><AppShell/></MemoryRouter></QueryClientProvider>);
 await screen.findByText('RI Operator');
 expect(screen.queryByRole('link',{name:'Packet Health'})).not.toBeInTheDocument();
 expect(screen.queryByRole('link',{name:'GPS / SIM Lookup'})).not.toBeInTheDocument();
});
it('shows packet-health navigation when an admin has a grant',async()=>{
 mocks.allowed=true;
 render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><AppShell/></MemoryRouter></QueryClientProvider>);
 await waitFor(()=>expect(screen.getByRole('link',{name:'Packet Health'})).toBeVisible());
 expect(screen.queryByRole('link',{name:'GPS / SIM Lookup'})).not.toBeInTheDocument();
});

it('uses the SIM-card and satellite-dish icons for super-admin diagnostics',()=>{
 mocks.role='SUPER_ADMIN';render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><AppShell/></MemoryRouter></QueryClientProvider>);
 expect(screen.getByRole('link',{name:'GPS / SIM Lookup'}).querySelector('svg')).toHaveAttribute('data-icon','sim-card');
 expect(screen.getByRole('link',{name:'Packet Health'}).querySelector('svg')).toHaveAttribute('data-icon','satellite-dish');
});

it('shows live vehicle transitions once, speaks after opt-in, and reconnects with the refreshed token',()=>{
 mocks.token='first';
 const sockets=[{on:vi.fn(),off:vi.fn(),disconnect:vi.fn()},{on:vi.fn(),off:vi.fn(),disconnect:vi.fn()}];
 mocks.io.mockReturnValueOnce(sockets[0]).mockReturnValueOnce(sockets[1]);
 const speak=vi.fn(),cancel=vi.fn();
 vi.stubGlobal('speechSynthesis',{speak,cancel});
 vi.stubGlobal('SpeechSynthesisUtterance',function(this:{text:string},text:string){this.text=text});
 render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><AppShell/></MemoryRouter></QueryClientProvider>);
 const idle={id:'idle',vehicleNumber:'HRTY6789',eventType:'VEHICLE_IDLE',message:'Vehicle HRTY6789 is idle.'};
 const receive=sockets[0].on.mock.calls[0][1];
 act(()=>receive(idle));
 expect(screen.getByText(idle.message)).toBeVisible();
 expect(speak).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Notifications, new alerts'}));
 fireEvent.click(screen.getByRole('button',{name:'Voice alerts'}));
 act(()=>{mocks.token='rotated';window.dispatchEvent(new Event('fleet-session'))});
 expect(sockets[0].disconnect).toHaveBeenCalledOnce();
 expect(mocks.io).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({auth:{token:'rotated'}}));
 const stopped={...idle,id:'stop',eventType:'VEHICLE_STOPPED',message:'Vehicle HRTY6789 has stopped.'};
 const receiveAfterRefresh=sockets[1].on.mock.calls[0][1];
 act(()=>{receiveAfterRefresh(stopped);receiveAfterRefresh(stopped)});
 const panel=screen.getByRole('region',{name:'Recent notifications'});
 expect(within(panel).getByText(stopped.message)).toBeVisible();
 expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
 expect(speak.mock.calls.map(call=>call[0].text)).toEqual(['Vehicle voice alerts enabled.','Vehicle H R T Y 6 7 8 9 has stopped.']);
 const offline={...idle,id:'offline',eventType:'VEHICLE_UNREACHABLE',message:'Vehicle HRTY6789 is unreachable.'};
 act(()=>{receiveAfterRefresh(offline);receiveAfterRefresh(offline)});
 expect(within(panel).getByText(offline.message)).toBeVisible();
 expect(speak).toHaveBeenCalledTimes(3);
 expect(speak.mock.calls[2][0].text).toBe('Vehicle H R T Y 6 7 8 9 is unreachable.');
 const cut={...idle,id:'power',eventType:'BATTERY_DISCONNECTED',message:'Vehicle HRTY6789 main power has been disconnected.'};
 act(()=>{receiveAfterRefresh(cut);receiveAfterRefresh(cut)});
 expect(within(panel).getByText(cut.message)).toBeVisible();
 expect(speak).toHaveBeenCalledTimes(4);
 expect(speak.mock.calls[3][0].text).toBe('Vehicle H R T Y 6 7 8 9 main power has been disconnected.');
});
