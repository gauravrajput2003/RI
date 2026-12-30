import axios,{type AxiosError,type InternalAxiosRequestConfig} from 'axios';import {getSessionVersion,getTokens,replaceTokens,setTokens} from '../../lib/auth';import type {Envelope,Tokens} from '../../types';
type SessionRequest=InternalAxiosRequestConfig&{_retried?:boolean;_sessionVersion?:number;_accessToken?:string};
export const api=axios.create({baseURL:import.meta.env.VITE_API_URL||'http://localhost:3000/api/v1',timeout:15000,headers:{Accept:'application/json'}});
let refresh:{version:number;promise:Promise<void>}|null=null;
// Only the credential endpoints are excluded from token refresh. /auth/permissions and every other call must refresh an expired access token.
const credentialPaths=['/auth/login','/auth/refresh','/auth/logout'];
const isCredentialRequest=(url?:string)=>credentialPaths.some(path=>url?.includes(path));
api.interceptors.request.use((request:SessionRequest)=>{
  if(isCredentialRequest(request.url))return request;
  const version=getSessionVersion();
  if(request._retried&&request._sessionVersion!==version)throw new axios.CanceledError('Session changed');
  request._sessionVersion=version;
  request._accessToken=getTokens()?.accessToken;
  if(request._accessToken)request.headers.set('Authorization',`Bearer ${request._accessToken}`);
  else request.headers.delete('Authorization');
  return request;
});
api.interceptors.response.use(response=>{
  const request=response.config as SessionRequest;
  if(request._sessionVersion!==undefined&&request._sessionVersion!==getSessionVersion())throw new axios.CanceledError('Session changed');
  return response;
},async(error:AxiosError)=>{
  const request=error.config as SessionRequest|undefined;
  const version=getSessionVersion();
  if(!request||request._sessionVersion!==version)throw error;
  if(error.response?.status===403)window.dispatchEvent(new Event('fleet-permissions'));
  const tokens=getTokens();
  if(error.response?.status!==401||request._retried||!tokens||!request._accessToken)throw error;
  if(!tokens.refreshToken){setTokens(null);throw error}
  request._retried=true;
  if(request._accessToken===tokens.accessToken){
    if(refresh?.version!==version){
      const promise=(async()=>{
        try{
          const {data}=await axios.post<Envelope<Tokens>>(`${api.defaults.baseURL}/auth/refresh`,{refreshToken:tokens.refreshToken},{timeout:15000});
          if(getSessionVersion()!==version)throw new axios.CanceledError('Session changed');
          const next=data.data;
          if(!next||typeof next.accessToken!=='string'||!next.accessToken||typeof next.refreshToken!=='string'||!next.refreshToken)throw new Error('Invalid token response');
          replaceTokens(next);
        }catch(cause){
          if(axios.isAxiosError(cause)&&cause.response?.status===401&&getSessionVersion()===version)setTokens(null);
          throw cause;
        }
      })();
      refresh={version,promise};
      void promise.finally(()=>{if(refresh?.promise===promise)refresh=null}).catch(()=>undefined);
    }
    await refresh.promise;
  }
  return api(request);
});
export const errorMessage=(error:unknown)=>axios.isAxiosError(error)?(error.response?.data as Envelope<never>|undefined)?.error?.message||(error.response?'The request could not be completed.':'Fleet services are offline. Check the API connection.'):'The request could not be completed.';
