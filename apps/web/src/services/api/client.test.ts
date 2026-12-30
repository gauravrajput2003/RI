import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import axios,{AxiosError,type InternalAxiosRequestConfig} from 'axios';
import {api} from './client';
import {getTokens,setTokens} from '../../lib/auth';

const fail=(config:InternalAxiosRequestConfig,status?:number)=>Promise.reject(new AxiosError('failed',status?'ERR_BAD_REQUEST':'ERR_NETWORK',config,undefined,status?{data:{},status,statusText:'',headers:{},config} as never:undefined));
let seen:string[];
beforeEach(()=>{
  seen=[];sessionStorage.clear();setTokens({accessToken:'old',refreshToken:'refresh-1'});
  // The server accepts only the refreshed access token.
  api.defaults.adapter=async config=>{
    const bearer=String(config.headers.get('Authorization')),url=String(config.url);seen.push(`${url} ${bearer}`);
    if(url.startsWith('/auth/login'))return fail(config,401);
    return bearer==='Bearer new'?{data:{ok:true},status:200,statusText:'OK',headers:{},config}:fail(config,401);
  };
});
afterEach(()=>{vi.restoreAllMocks();sessionStorage.clear()});
const refreshWith=(result:'ok'|number|'network')=>vi.spyOn(axios,'post').mockImplementation(async()=>{
  if(result==='ok')return {data:{data:{accessToken:'new',refreshToken:'refresh-2'}}};
  throw new AxiosError('failed',result==='network'?'ERR_NETWORK':'ERR_BAD_REQUEST',undefined,undefined,result==='network'?undefined:{data:{},status:result,statusText:'',headers:{},config:{} as never});
});

describe('session refresh',()=>{
  it('refreshes an expired access token for /auth/permissions instead of logging out, then retries the request',async()=>{
    const post=refreshWith('ok');
    const response=await api.get('/auth/permissions');
    expect(response.status).toBe(200);expect(post).toHaveBeenCalledTimes(1);
    expect(String(post.mock.calls[0][0])).toMatch(/\/auth\/refresh$/);expect(post.mock.calls[0][1]).toEqual({refreshToken:'refresh-1'});
    expect(getTokens()).toEqual({accessToken:'new',refreshToken:'refresh-2'});
    expect(seen).toEqual(['/auth/permissions Bearer old','/auth/permissions Bearer new']);
  });
  it('shares one refresh between concurrent requests',async()=>{
    const post=refreshWith('ok');
    await Promise.all([api.get('/auth/permissions'),api.get('/dashboard/vehicles'),api.get('/fleet-vehicles')]);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it.each([['rate limited (429)',429],['server error (503)',503],['forbidden (403)',403],['network error','network' as const]])('keeps the session when the refresh itself fails with %s',async(_name,result)=>{
    refreshWith(result);
    await expect(api.get('/auth/permissions')).rejects.toBeTruthy();
    expect(getTokens()).toEqual({accessToken:'old',refreshToken:'refresh-1'});
  });
  it('ends the session when the server rejects the refresh token',async()=>{
    refreshWith(401);
    await expect(api.get('/auth/permissions')).rejects.toBeTruthy();
    expect(getTokens()).toBeNull();
  });
  it('does not try to refresh for a failed login',async()=>{
    const post=refreshWith('ok');
    await expect(api.post('/auth/login',{})).rejects.toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
  it('ends the session when there is no refresh token to use',async()=>{
    setTokens({accessToken:'old',refreshToken:''});const post=refreshWith('ok');
    await expect(api.get('/fleet-vehicles')).rejects.toBeTruthy();
    expect(post).not.toHaveBeenCalled();expect(getTokens()).toBeNull();
  });
});

const first = { accessToken: 'first-access', refreshToken: 'first-refresh' };
const rotated = { accessToken: 'rotated-access', refreshToken: 'rotated-refresh' };
const response = (config:InternalAxiosRequestConfig, status:number) => ({config,status,data:{},headers:{},statusText:''});
const unauthorized = (config:InternalAxiosRequestConfig) => new AxiosError('Unauthorized',undefined,config,undefined,response(config,401));
function deferred<T>(){
  let resolve!:(value:T)=>void;
  let reject!:(reason:unknown)=>void;
  const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no});
  return {promise,resolve,reject};
}

it('uses already-rotated tokens on a delayed 401 without another refresh',async()=>{
  setTokens(first);
  const started=deferred<void>();
  const delayed=deferred<void>();
  const refresh=vi.spyOn(axios,'post').mockResolvedValue({data:{data:rotated}});
  api.defaults.adapter=async config=>{
    if(config.headers.get('Authorization')===`Bearer ${rotated.accessToken}`)return response(config,200);
    if(config.url==='/slow'){started.resolve();await delayed.promise}
    throw unauthorized(config);
  };
  const slow=api.get('/slow');
  await started.promise;
  await api.get('/fast');
  delayed.resolve();
  await slow;
  expect(refresh).toHaveBeenCalledOnce();
});

it('keeps the signed-in session when a credential request or retried resource returns 401',async()=>{
  setTokens(first);
  const refresh=vi.spyOn(axios,'post').mockResolvedValue({data:{data:rotated}});
  api.defaults.adapter=async config=>{throw unauthorized(config)};
  await expect(api.post('/auth/login')).rejects.toThrow('Unauthorized');
  expect(getTokens()).toEqual(first);
  expect(refresh).not.toHaveBeenCalled();
  await expect(api.get('/vehicles')).rejects.toThrow('Unauthorized');
  expect(getTokens()).toEqual(rotated);
  expect(refresh).toHaveBeenCalledOnce();
});

it('leaves a newer login alone when the previous session refresh is rejected',async()=>{
  setTokens(first);
  const started=deferred<void>();
  const refresh=deferred<never>();
  vi.spyOn(axios,'post').mockImplementation(()=>{started.resolve();return refresh.promise});
  api.defaults.adapter=async config=>{throw unauthorized(config)};
  const pending=expect(api.get('/vehicles')).rejects.toThrow('Unauthorized');
  await started.promise;
  setTokens(rotated);
  refresh.reject(unauthorized({} as InternalAxiosRequestConfig));
  await pending;
  expect(getTokens()).toEqual(rotated);
});
