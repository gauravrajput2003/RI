import * as TaskManager from 'expo-task-manager';
import {isNativePushAvailable,loadNativeNotifications} from './native';
import * as Speech from 'expo-speech';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState,Platform} from 'react-native';
import {tokenStorage} from '../storage/tokens';
import {parsePushVehicleAlert,parseVehicleAlert,spokenAlert} from './events';
export const VOICE_TASK='fleet-vehicle-voice';
export const PUSH_SESSION='fleet.push.session.v1';
let claims:Promise<unknown>=Promise.resolve();
let backgroundSpeech=Promise.resolve();
async function claim(id:string,channel:'voice'|'popup'){
 const key=`fleet.alert.${channel}.v1`;
 const seen:Record<string,number>=JSON.parse(await AsyncStorage.getItem(key)??'{}');
 if(seen[id])return false;
 const now=Date.now();
 for(const [event,at] of Object.entries(seen))if(now-at>600000)delete seen[event];
 seen[id]=now;
 await AsyncStorage.setItem(key,JSON.stringify(seen));return true;
}
export function claimAlert(id:string,channel:'voice'|'popup'){const result=claims.catch(()=>{}).then(()=>claim(id,channel));claims=result;return result;}
if(Platform.OS==='android'&&isNativePushAvailable()&&!TaskManager.isTaskDefined(VOICE_TASK))TaskManager.defineTask(VOICE_TASK,async({data,error})=>{
 if(error||!data)return;
 const task=data as {data?:unknown;notification?:{request?:{content?:{data?:unknown}}}};
 const alert=parsePushVehicleAlert(task.notification?.request?.content?.data)??parsePushVehicleAlert(task.data);
 // Android can deliver both the visible push and its data-only companion.
 // Claim the shared event ID once, and never speak a notification tap.
 if(!alert||AppState.currentState==='active')return;
 if(!alert.voiceOnly&&(!alert.speakVehicle||task.notification))return;
 const saved=JSON.parse(await AsyncStorage.getItem(PUSH_SESSION)??'null');
 const auth=JSON.parse(await tokenStorage.getItem('fleet.auth.tokens')??'null');
 if(!saved?.enabled||!saved.voice||saved.userId!==alert.userId||!auth?.sessionKey||saved.sessionKey!==auth.sessionKey)return;
 const speech=backgroundSpeech.catch(()=>{}).then(async()=>{
  // Allow the three-second native notification clip to finish first.
  if(alert.recordedPower&&alert.eventType==='BATTERY_DISCONNECTED')await new Promise(resolve=>setTimeout(resolve,3600));
  const latest=JSON.parse(await AsyncStorage.getItem(PUSH_SESSION)??'null');
  const latestAuth=JSON.parse(await tokenStorage.getItem('fleet.auth.tokens')??'null');
  const preferences=JSON.parse(await AsyncStorage.getItem('fleet.settings.v1')??'null');
  if(preferences?.state?.alertNotification===false||preferences?.state?.voiceAssistance===false)return;
  if(!latest?.enabled||!latest.voice||latest.sessionKey!==saved.sessionKey||latestAuth?.sessionKey!==auth.sessionKey)return;
  if(AppState.currentState==='active'||!parseVehicleAlert(alert)||!await claimAlert(alert.id,'voice'))return;
  await new Promise<void>(resolve=>{
   const timeout=setTimeout(resolve,20000);
   const finish=()=>{clearTimeout(timeout);resolve();};
   Speech.speak(spokenAlert(alert),{language:'en-IN',rate:0.9,onDone:finish,onError:finish,onStopped:finish});
  });
 });
 backgroundSpeech=speech;
 await speech;
});
export async function registerVoiceTask(){if(Platform.OS==='android')await loadNativeNotifications()?.registerTaskAsync(VOICE_TASK);}
