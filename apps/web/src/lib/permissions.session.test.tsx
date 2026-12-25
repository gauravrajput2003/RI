import '@testing-library/jest-dom/vitest';
import {act,cleanup,render,screen} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {PermissionsProvider} from './permissions';

const session=vi.hoisted(()=>({tokens:null as {accessToken:string;refreshToken:string}|null,get:vi.fn()}));
vi.mock('./auth',()=>({claims:()=>session.tokens?{id:'u1',role:'SUPER_ADMIN'}:null,getTokens:()=>session.tokens,setTokens:vi.fn()}));
vi.mock('../services/api/client',()=>({api:{get:session.get},errorMessage:(error:Error)=>error.message}));

const app=()=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
  <MemoryRouter initialEntries={['/admin/packet-health']}><Routes>
    <Route path="/login" element={<h1>Login page</h1>}/>
    <Route path="*" element={<PermissionsProvider><h1>Workspace</h1></PermissionsProvider>}/>
  </Routes></MemoryRouter></QueryClientProvider>);
beforeEach(()=>{session.tokens={accessToken:'a',refreshToken:'r'};session.get.mockReset().mockResolvedValue({data:{data:{id:'u1',role:'SUPER_ADMIN',permissions:[]}}})});
afterEach(cleanup);

it('goes to the login page instead of loading forever when there is no session',async()=>{
  session.tokens=null;app();
  expect(await screen.findByRole('heading',{name:'Login page'})).toBeInTheDocument();
  expect(screen.queryByText(/Loading access permissions/)).not.toBeInTheDocument();expect(session.get).not.toHaveBeenCalled();
});
it('leaves the loading screen for the login page when the session ends while the app is open',async()=>{
  app();expect(await screen.findByRole('heading',{name:'Workspace'})).toBeInTheDocument();
  await act(async()=>{session.tokens=null;window.dispatchEvent(new Event('fleet-session'))});
  expect(await screen.findByRole('heading',{name:'Login page'})).toBeInTheDocument();
  expect(screen.queryByText(/Loading access permissions/)).not.toBeInTheDocument();
});
