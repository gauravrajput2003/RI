import type {QueryClient} from '@tanstack/react-query';
import {AppState,Platform,Vibration} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {loadNativeNotifications} from './native';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import {api} from '../api/client';
import {useAuthStore} from '../../store/authStore';
import {useSettingsStore} from '../../store/settingsStore';
import {useNotificationStore} from '../../store/notificationStore';
import {parsePushVehicleAlert,parseVehicleAlert,subscribeMobileAlerts,spokenAlert,isParkingWarning} from './events';
import {claimAlert,PUSH_SESSION,registerVoiceTask} from './background';
import {voiceQueue,stopVoice} from './voice';
import {config} from '../../constants/config';
import {prepareIosVehicleSounds} from './ios-sounds';
import {playParkingAlarm,stopParkingAlarm} from './parking-sound';
import {playVehicleChime} from './chime';

const stateEvents=new Set(['VEHICLE_IDLE','VEHICLE_RUNNING','VEHICLE_STOPPED','VEHICLE_UNREACHABLE','BATTERY_DISCONNECTED']);

export function startNotificationRuntime(queryClient?:QueryClient){
 if(config.demoMode)return()=>{};
 let disposed=false,generation=0,timer:ReturnType<typeof setTimeout>|undefined;
 let sessionKey=useAuthStore.getState().sessionKey;
 const preview=Platform.OS==='web';
 const Notifications=loadNativeNotifications();
 const status=(text:string)=>useNotificationStore.setState({status:text});
 let iosPreparation:Promise<string[]>=Promise.resolve([]);
 let lastPushToken:string|null=null;
 const channels=async()=>{
  if(Platform.OS!=='android'||!Notifications)return;
  for(const vibrate of [true,false])await Notifications.setNotificationChannelAsync(`vehicle-power-voice-v1-${vibrate?'vibrate':'quiet'}`,{
   name:`Main power disconnected (${vibrate?'vibration':'no vibration'})`,importance:Notifications.AndroidImportance.HIGH,
   sound:'vehicle_power_disconnected.wav',enableVibrate:vibrate,vibrationPattern:vibrate?[0,250,100,250]:[0],
  });
  for(const kind of ['running','idle','stopped'])for(const vibrate of [true,false])await Notifications.setNotificationChannelAsync(`vehicle-voice-${kind}-${vibrate?'vibrate':'quiet'}`,{
   name:`Spoken vehicle ${kind} (${vibrate?'vibration':'no vibration'})`,importance:Notifications.AndroidImportance.HIGH,
   sound:`vehicle_${kind}.wav`,enableVibrate:vibrate,vibrationPattern:vibrate?[0,250,100,250]:[0],
  });
  for(const sound of [true,false])for(const vibrate of [true,false])await Notifications.setNotificationChannelAsync(
   `vehicle-alerts-${sound?'sound':'silent'}-${vibrate?'vibrate':'quiet'}`,{
    name:`Vehicle alerts (${sound?'sound':'silent'}, ${vibrate?'vibration':'no vibration'})`,
    importance:Notifications.AndroidImportance.HIGH,sound:sound?'default':null,
    enableVibrate:vibrate,vibrationPattern:vibrate?[0,250,100,250]:[0],
   });
 };
 const configure=async()=>{
  const version=++generation,auth=useAuthStore.getState(),settings=useSettingsStore.getState();
  if(!auth.tokens||!auth.sessionKey){await AsyncStorage.removeItem(PUSH_SESSION);return;}
  const idKey=`fleet.push.installation.v1.${auth.sessionKey}`;
  let installationId=await AsyncStorage.getItem(idKey);
  if(!installationId){installationId='xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.floor(Math.random()*16);return(c==='x'?r:(r&3)|8).toString(16);});await AsyncStorage.setItem(idKey,installationId);}
  let expoToken:string|null=null;let voiceVehicles:string[]=[];let voicePreparationFailed=false;
  let pushIssue:string|undefined;
  if(Notifications&&settings.alertNotification){
   try{
    if(!Device.isDevice)pushIssue='Use a physical phone for background push alerts.';
    else{
     await channels();
     const permission=await Notifications.getPermissionsAsync();
     const granted=permission.granted||(permission.canAskAgain&&(await Notifications.requestPermissionsAsync()).granted);
     const projectId=Constants.expoConfig?.extra?.eas?.projectId??Constants.easConfig?.projectId;
     if(!granted)pushIssue='Phone notification permission is off. Enable it in phone settings for background alerts.';
     else if(!projectId)pushIssue='The push project is not configured for this build.';
     else expoToken=(await Notifications.getExpoPushTokenAsync({projectId})).data;
    }
   }catch{
    expoToken=lastPushToken;
    pushIssue='Phone push setup could not be refreshed. Check the connection and push credentials.';
   }
   if(!pushIssue)lastPushToken=expoToken;
   else if(!expoToken)lastPushToken=null;
   if(expoToken&&Platform.OS==='android'&&settings.voiceAssistance){
    await registerVoiceTask().catch(()=>{voicePreparationFailed=true;});
   }
   if(expoToken&&Platform.OS==='ios'&&settings.voiceAssistance){
    status('Preparing spoken vehicle notifications…');
    iosPreparation=iosPreparation.catch(()=>[]).then(()=>prepareIosVehicleSounds(()=>!disposed&&version===generation&&useAuthStore.getState().sessionKey===auth.sessionKey));
    voiceVehicles=await iosPreparation.catch(()=>{voicePreparationFailed=true;return [];});
   }
  }
  const current=useAuthStore.getState();
  if(disposed||version!==generation||current.sessionKey!==auth.sessionKey||!current.tokens)return;
  // Web/Expo Go can still receive foreground events; neither can receive this
  // project's native phone push token without an installed build.
  const body={installationId,expoToken,platform:expoToken?Platform.OS:'web',refreshToken:current.tokens.refreshToken,
   enabled:settings.alertNotification,sound:settings.sound,vibration:settings.vibration,voice:settings.voiceAssistance,powerVoiceChannel:Platform.OS==='android'&&Boolean(expoToken),voiceVehicles};
  const response=await api.put<{data:{userId:string}}>('/mobile/push-device',body);
  if(disposed||version!==generation||useAuthStore.getState().sessionKey!==auth.sessionKey)return;
  await AsyncStorage.setItem(PUSH_SESSION,JSON.stringify({userId:response.data.data.userId,sessionKey:auth.sessionKey,
   enabled:settings.alertNotification,voice:settings.voiceAssistance}));
  if(Notifications&&!settings.alertNotification){lastPushToken=null;await Notifications.unregisterForNotificationsAsync().catch(()=>{});}
  status(!settings.alertNotification?'Vehicle alerts are off.':pushIssue?`Alerts work while the app is open and connected. ${pushIssue}`:expoToken?(voicePreparationFailed?'Phone push registered. Full vehicle-number speech is unavailable in the background.':'Phone push registered.'):
   preview?'Web preview: voice and popups work while this page is open.':'Expo Go: foreground alerts only. Install a development build for phone push.');
 };
 const schedule=()=>{clearTimeout(timer);timer=setTimeout(()=>{const expected=generation+1;void configure().catch(()=>{if(!disposed&&generation===expected)status('Push setup unavailable. Check the connection and phone push credentials.');});},300);};
 const receive=async(payload:unknown)=>{
  const alert=parseVehicleAlert(payload),settings=useSettingsStore.getState(),auth=useAuthStore.getState();
  if(!alert||!auth.sessionKey||!settings.alertNotification||AppState.currentState!=='active')return;
  const expected=auth.sessionKey;
  let chime:Promise<void>|undefined;
  if(alert.userId){const saved=JSON.parse(await AsyncStorage.getItem(PUSH_SESSION)??'null');if(saved?.userId!==alert.userId||saved.sessionKey!==expected)return;}
  if(!alert.voiceOnly&&await claimAlert(alert.id,'popup')){
   if(alert.eventType==='VEHICLE_UNREACHABLE'){
    void queryClient?.invalidateQueries({queryKey:['vehicles','latest',alert.vehicleId]});
    void queryClient?.invalidateQueries({queryKey:['vehicles','list']});
   }
   if(disposed||useAuthStore.getState().sessionKey!==expected||AppState.currentState!=='active')return;
   const previous=useNotificationStore.getState().alert;
   if(isParkingWarning(alert)||alert.eventType==='PARKING_RETURNED'&&previous?.vehicleId===alert.vehicleId){stopVoice();stopParkingAlarm();}
   useNotificationStore.getState().show(alert);
   if(settings.sound&&stateEvents.has(alert.eventType))playVehicleChime();
   // Routine state announcements must not talk over an urgent parking siren.
   if(!isParkingWarning(alert)&&isParkingWarning(useNotificationStore.getState().alert??alert))return;
   if(settings.vibration)Vibration.vibrate([0,250,100,250]);
   if(settings.sound&&(alert.eventType==='PARKING_MOVEMENT'||alert.eventType==='PARKING_REMINDER'))chime=playParkingAlarm().catch(()=>{});
  }
  // A siren failure must not suppress the popup or spoken warning.
  await chime;
  if(isParkingWarning(alert)&&useNotificationStore.getState().alert?.id!==alert.id)return;
  if(settings.voiceAssistance&&await claimAlert(alert.id,'voice')){
   if(!disposed&&AppState.currentState==='active'&&useAuthStore.getState().sessionKey===expected&&useSettingsStore.getState().voiceAssistance&&useSettingsStore.getState().alertNotification)voiceQueue.add(spokenAlert(alert));
  }
 };
 const stopEvents=subscribeMobileAlerts(payload=>{void receive(payload).catch(()=>{});});
 const stopSettings=useSettingsStore.subscribe((state,previous)=>{
  if(!state.voiceAssistance||!state.alertNotification)stopVoice();
  if(!state.sound||!state.alertNotification)stopParkingAlarm();
  if(!state.alertNotification)useNotificationStore.getState().clear();
  if(state.alertNotification!==previous.alertNotification||state.voiceAssistance!==previous.voiceAssistance||state.sound!==previous.sound||state.vibration!==previous.vibration)schedule();
 });
 const stopAuth=useAuthStore.subscribe((state,previous)=>{
  if(state.sessionKey!==sessionKey){sessionKey=state.sessionKey;lastPushToken=null;stopVoice();stopParkingAlarm();useNotificationStore.getState().clear();void AsyncStorage.removeItem(PUSH_SESSION);if(Notifications&&!state.sessionKey){void Notifications.unregisterForNotificationsAsync().catch(()=>{});void Notifications.dismissAllNotificationsAsync().catch(()=>{});}}
  if(state.tokens!==previous.tokens||state.sessionKey!==previous.sessionKey)schedule();
 });
 let stopReceived:(()=>void)|undefined;
 if(Notifications){
  Notifications.setNotificationHandler({handleNotification:async notification=>{
   const settings=useSettingsStore.getState();
   const auth=useAuthStore.getState();
   const saved=JSON.parse(await AsyncStorage.getItem(PUSH_SESSION)??'null');
   const alert=parsePushVehicleAlert(notification.request.content.data);
   const visible=Boolean(alert&&!alert.voiceOnly&&auth.sessionKey&&settings.alertNotification&&saved?.sessionKey===auth.sessionKey&&saved.userId===alert.userId);
   return {shouldShowBanner:false,shouldShowList:visible,
    shouldPlaySound:visible&&settings.sound&&!settings.voiceAssistance&&!stateEvents.has(alert?.eventType??''),shouldSetBadge:false};
  }});
  const listener=Notifications.addNotificationReceivedListener(notification=>{
   if(notification.request.content.data?.localAlert)return;
   void receive(parsePushVehicleAlert(notification.request.content.data)).catch(()=>{});
  });stopReceived=()=>listener.remove();
 }
 let fleetSignature='';
 const stopFleet=queryClient?.getQueryCache().subscribe(event=>{
  if(event.type!=='updated'||event.query.queryKey[0]!=='vehicles'||event.query.queryKey[1]!=='list')return;
  const snapshot=event.query.state.data as {pages?:{data?:{id:string;vehicle_number:string}[]}[]}|undefined;
  const signature=(snapshot?.pages?.flatMap(page=>page.data??[]).map(vehicle=>`${vehicle.id}:${vehicle.vehicle_number}`).sort()??[]).join('|');
  if(signature&&signature!==fleetSignature){fleetSignature=signature;schedule();}
 });
 const app=AppState.addEventListener('change',state=>{if(state==='active')schedule();else{stopVoice();stopParkingAlarm();}});
 schedule();
 return()=>{disposed=true;generation++;clearTimeout(timer);stopEvents();stopSettings();stopAuth();stopReceived?.();stopFleet?.();app.remove();stopVoice();stopParkingAlarm();};
}
