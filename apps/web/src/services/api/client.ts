import axios,{AxiosError,type InternalAxiosRequestConfig} from 'axios';import {getTokens,setTokens} from '../../lib/auth';import type {Envelope,Tokens} from '../../types';
type Retried=InternalAxiosRequestConfig&{_retried?:boolean};
export const api=axios.create({baseURL:import.meta.env.VITE_API_URL||'http://localhost:3000/api/v1',timeout:15000,headers:{Accept:'application/json'}});
let refresh:Promise<void>|null=null;
api.interceptors.request.use(request=>{const token=getTokens()?.accessToken;if(token)request.headers.set('Authorization',`Bearer ${token}`);return request});
// Only the credential endpoints are excluded from token refresh. /auth/permissions and every other call must refresh an expired access token.
const credentialPaths=['/auth/login','/auth/refresh','/auth/logout'];
const isCredentialRequest=(url?:string)=>credentialPaths.some(path=>url?.includes(path));
// Only a refresh token the server rejected ends the session. A network error, 429 or 5xx keeps it so a retry can succeed.
const sessionRejected=(error:unknown)=>{const status=(error as AxiosError|undefined)?.response?.status;return status===400||status===401||status===403};
api.interceptors.response.use(r=>r,async(error:AxiosError)=>{
  if(error.response?.status===403)window.dispatchEvent(new Event('fleet-permissions'));
  const request=error.config as Retried|undefined;
  if(!request||error.response?.status!==401||request._retried||isCredentialRequest(request.url)){if(error.response?.status===401)setTokens(null);throw error}
  request._retried=true;
  const token=getTokens()?.refreshToken;
  if(!token){setTokens(null);throw error}
  refresh??=(async()=>{try{const {data}=await axios.post<Envelope<Tokens>>(`${api.defaults.baseURL}/auth/refresh`,{refreshToken:token},{timeout:15000});setTokens(data.data)}catch(cause){if(sessionRejected(cause))setTokens(null);throw cause}finally{refresh=null}})();
  await refresh;return api(request);
});
export const errorMessage=(error:unknown)=>axios.isAxiosError(error)?(error.response?.data as Envelope<never>|undefined)?.error?.message||(error.response?'The request could not be completed.':'Fleet services are offline. Check the API connection.'):'The request could not be completed.';
