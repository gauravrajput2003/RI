import {afterEach,beforeEach,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({disk:new Map<string,string>(),appState:'active',backgroundTask:undefined as undefined|((payload:unknown)=>Promise<void>),auth:{tokens:{accessToken:'access',refreshToken:'refresh'},sessionKey:'session'},settings:{alertNotification:true,voiceAssistance:true,sound:true,vibration:true},authListener:undefined as undefined|((next:unknown,previous:unknown)=>void),settingsListener:undefined as undefined|((next:unknown,previous:unknown)=>void),received:undefined as undefined|((notification:unknown)=>void),speak:vi.fn(),stop:vi.fn(),vibrate:vi.fn(),put:vi.fn().mockResolvedValue({data:{data:{userId:'client'}}}),unregister:vi.fn().mockResolvedValue(undefined)}));
vi.mock('react-native',()=>({Platform:{OS:'android'},AppState:{get currentState(){return state.appState},addEventListener:()=>({remove:vi.fn()})},Vibration:{vibrate:state.vibrate}}));
vi.mock('@react-native-async-storage/async-storage',()=>({default:{getItem:async(key:string)=>state.disk.get(key)??null,setItem:async(key:string,value:string)=>{state.disk.set(key,value);},removeItem:async(key:string)=>{state.disk.delete(key);}}}));
vi.mock('expo-constants',()=>({default:{appOwnership:'standalone',expoConfig:{extra:{eas:{projectId:'project'}}}}}));
vi.mock('expo-device',()=>({isDevice:true}));
vi.mock('expo',()=>({requireOptionalNativeModule:()=>null}));
vi.mock('expo-task-manager',()=>({isTaskDefined:()=>false,defineTask:(_name:string,task:typeof state.backgroundTask)=>{state.backgroundTask=task}}));
vi.mock('expo-speech',()=>({speak:state.speak,stop:state.stop}));
const native=vi.hoisted(()=>({channel:vi.fn().mockResolvedValue(undefined),getPushToken:vi.fn().mockResolvedValue({data:'ExpoPushToken[test]'}),registerTask:vi.fn().mockResolvedValue(undefined)}));
vi.mock('./native',()=>({isNativePushAvailable:()=>true,loadNativeNotifications:()=>({AndroidImportance:{HIGH:4},setNotificationChannelAsync:native.channel,getPermissionsAsync:vi.fn().mockResolvedValue({granted:true}),getExpoPushTokenAsync:native.getPushToken,registerTaskAsync:native.registerTask,setNotificationHandler:vi.fn(),addNotificationReceivedListener:(fn:typeof state.received)=>{state.received=fn;return{remove:vi.fn()};},unregisterForNotificationsAsync:state.unregister,dismissAllNotificationsAsync:vi.fn().mockResolvedValue(undefined)})}));
vi.mock('../api/client',()=>({api:{put:state.put}}));
vi.mock('../api/vehicles',()=>({getVehicles:vi.fn()}));
vi.mock('../storage/tokens',()=>({tokenStorage:{getItem:async()=>JSON.stringify({sessionKey:state.auth.sessionKey})}}));
vi.mock('../../constants/config',()=>({config:{demoMode:false}}));
vi.mock('../../store/authStore',()=>({useAuthStore:{getState:()=>state.auth,subscribe:(fn:typeof state.authListener)=>{state.authListener=fn;return()=>{};}}}));
vi.mock('../../store/settingsStore',()=>({useSettingsStore:{getState:()=>state.settings,subscribe:(fn:typeof state.settingsListener)=>{state.settingsListener=fn;return()=>{};}}}));
import {startNotificationRuntime} from './runtime';
import {playParkingAlarm} from './parking-sound';
import {playVehicleChime} from './chime';
vi.mock('./chime',()=>({playVehicleChime:vi.fn()}));
vi.mock('./parking-sound',()=>({playParkingAlarm:vi.fn().mockResolvedValue(undefined),stopParkingAlarm:vi.fn()}));
import {publishMobileAlert} from './events';
import {useNotificationStore} from '../../store/notificationStore';
let stop:(()=>void)|undefined;
beforeEach(()=>{vi.useFakeTimers();state.disk.clear();vi.clearAllMocks();useNotificationStore.getState().clear();state.appState='active';state.auth={tokens:{accessToken:'access',refreshToken:'refresh'},sessionKey:'session'};state.settings={alertNotification:true,voiceAssistance:true,sound:true,vibration:true};});
afterEach(()=>{stop?.();stop=undefined;vi.useRealTimers();});
it('registers preferences and speaks a socket/push event once with the real registration',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 expect(state.put).toHaveBeenCalledWith('/mobile/push-device',expect.objectContaining({voice:true,enabled:true,platform:'android',refreshToken:'refresh'}));
 const alert={id:'one',vehicleId:'bike',vehicleNumber:'AB12',eventType:'VEHICLE_RUNNING',message:'Vehicle AB12 has been started.',occurredAt:new Date().toISOString()};
 publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);
 state.received!({request:{content:{data:{dataString:JSON.stringify({...alert,userId:'client'})}}}});await vi.advanceTimersByTimeAsync(1);
 expect(state.speak).toHaveBeenCalledOnce();expect(state.speak.mock.calls[0][0]).toBe('Vehicle A B 1 2 has been started.');
 expect(state.vibrate).toHaveBeenCalledOnce();expect(useNotificationStore.getState().alert?.id).toBe('one');
 expect(playVehicleChime).toHaveBeenCalledOnce();
});
it.each([['VEHICLE_IDLE','is idle'],['VEHICLE_RUNNING','has been started'],['VEHICLE_STOPPED','has stopped'],['VEHICLE_UNREACHABLE','is unreachable']])('shows, chimes and speaks %s once',async(eventType,phrase)=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const alert={id:eventType,vehicleId:'bike',vehicleNumber:'AB12',eventType,message:`Vehicle AB12 ${phrase}.`,occurredAt:new Date().toISOString()};
 publishMobileAlert(alert);publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);
 expect(useNotificationStore.getState().alert?.message).toBe(alert.message);
 expect(playVehicleChime).toHaveBeenCalledOnce();
 expect(state.speak.mock.calls.map(c=>c[0])).toEqual([`Vehicle A B 1 2 ${phrase}.`]);
});
it('shows and speaks a real foreground alert when Android push token setup fails',async()=>{
 native.getPushToken.mockRejectedValueOnce(new Error('FCM unavailable'));
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 expect(state.put).toHaveBeenCalledWith('/mobile/push-device',expect.objectContaining({expoToken:null,enabled:true}));
 expect(useNotificationStore.getState().status).toContain('Phone push setup could not be refreshed');
 publishMobileAlert({id:'foreground',vehicleId:'bike',vehicleNumber:'AB12',eventType:'VEHICLE_RUNNING',message:'Vehicle AB12 has been started.',occurredAt:new Date().toISOString()});
 await vi.advanceTimersByTimeAsync(1);
 expect(useNotificationStore.getState().alert?.id).toBe('foreground');
 expect(state.speak).toHaveBeenCalledOnce();
});
it('registers Android visual push even when the background voice task cannot start',async()=>{
 native.registerTask.mockRejectedValueOnce(new Error('Voice task unavailable'));
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 expect(state.put).toHaveBeenCalledWith('/mobile/push-device',expect.objectContaining({expoToken:'ExpoPushToken[test]',enabled:true,voice:true}));
 expect(useNotificationStore.getState().status).toContain('Full vehicle-number speech is unavailable');
});
it('speaks a rapid idle-to-running burst in full, once per transition',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const base={vehicleId:'bike',vehicleNumber:'AB12',occurredAt:new Date().toISOString()};
 const idle={...base,id:'idle',eventType:'VEHICLE_IDLE',message:'Vehicle AB12 is idle.'};
 const running={...base,id:'run',eventType:'VEHICLE_RUNNING',message:'Vehicle AB12 has been started.'};
 publishMobileAlert(idle);publishMobileAlert(running);
 state.received!({request:{content:{data:{...idle,userId:'client'}}}});
 state.received!({request:{content:{data:{...running,userId:'client'}}}});
 await vi.advanceTimersByTimeAsync(1);
 expect(state.speak).toHaveBeenCalledOnce();
 expect(state.speak.mock.calls[0][0]).toBe('Vehicle A B 1 2 is idle.');
 state.speak.mock.calls[0][1].onDone();
 expect(state.speak.mock.calls.map(call=>call[0])).toEqual(['Vehicle A B 1 2 is idle.','Vehicle A B 1 2 has been started.']);
});
it('shows and speaks an overspeed warning from live vehicle alerts',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const alert={id:'overspeed',vehicleId:'bike',vehicleNumber:'AB12',eventType:'VEHICLE_OVERSPEED',
  message:'Vehicle AB12 is overspeeding at 48 km/h.',occurredAt:new Date().toISOString()};
 publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);
 expect(useNotificationStore.getState().alert).toMatchObject(alert);
 expect(state.speak.mock.calls[0][0]).toBe('Vehicle A B 1 2 is overspeeding at 48 km/h.');
});
it('speaks each plate promptly from the visible push or its companion, once per event',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 state.appState='background';
 const idle={id:'first',vehicleId:'bike',userId:'client',speakVehicle:true,vehicleNumber:'HY12AY1010',occurredAt:new Date().toISOString(),eventType:'VEHICLE_IDLE',message:'Vehicle HY12AY1010 is idle.'};
 const stopped={...idle,id:'second',vehicleId:'other',vehicleNumber:'KA01AB1234',eventType:'VEHICLE_STOPPED',message:'Vehicle has stopped.'};
 const tasks=[idle,{...idle,voiceOnly:true},stopped].map(alert=>state.backgroundTask!({data:{data:{dataString:JSON.stringify(alert)}}}));
 await vi.advanceTimersByTimeAsync(1);
 expect(state.speak.mock.calls[0][0]).toBe('Vehicle H Y 1 2 A Y 1 0 1 0 is idle.');
 state.speak.mock.calls[0][1].onDone();
 await vi.advanceTimersByTimeAsync(1);
 expect(state.speak.mock.calls[1][0]).toBe('Vehicle K A 0 1 A B 1 2 3 4 has stopped.');
 state.speak.mock.calls[1][1].onDone();
 await Promise.all(tasks);
 expect(state.speak).toHaveBeenCalledTimes(2);
});
it('serializes background speech and ignores duplicate deliveries',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 state.appState='background';
 const base={vehicleId:'bike',userId:'client',voiceOnly:true,vehicleNumber:'AB12',occurredAt:new Date().toISOString()};
 const idle={...base,id:'idle-bg',eventType:'VEHICLE_IDLE',message:'Vehicle AB12 is idle.'};
 const running={...base,id:'run-bg',eventType:'VEHICLE_RUNNING',message:'Vehicle AB12 has been started.'};
 const tasks=[idle,idle,running].map(alert=>state.backgroundTask!({data:{data:{dataString:JSON.stringify(alert)}}}));
 await vi.advanceTimersByTimeAsync(3001);
 expect(state.speak).toHaveBeenCalledOnce();
 state.speak.mock.calls[0][1].onDone();
 await vi.advanceTimersByTimeAsync(1);
 expect(state.speak.mock.calls.map(call=>call[0])).toEqual(['Vehicle A B 1 2 is idle.','Vehicle A B 1 2 has been started.']);
 state.speak.mock.calls[1][1].onDone();
 await Promise.all(tasks);
});
it('registers the high importance power channel and waits for the clip before reading the plate',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 expect(native.channel).toHaveBeenCalledWith('vehicle-power-voice-v1-vibrate',expect.objectContaining({importance:4,sound:'vehicle_power_disconnected.wav'}));
 expect(state.put).toHaveBeenCalledWith('/mobile/push-device',expect.objectContaining({powerVoiceChannel:true}));
 state.appState='background';
 const alert={id:'cut',userId:'client',vehicleId:'bike',vehicleNumber:'AB12',eventType:'BATTERY_DISCONNECTED',message:'Vehicle AB12 main power has been disconnected.',recordedPower:true,speakVehicle:true,occurredAt:new Date().toISOString()};
 const task=state.backgroundTask!({data:{data:{dataString:JSON.stringify(alert)}}});
 await vi.advanceTimersByTimeAsync(3500);expect(state.speak).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(150);expect(state.speak.mock.calls[0][0]).toBe('Vehicle A B 1 2 main power has been disconnected.');
 state.speak.mock.calls[0][1].onDone();await task;
});
it('announces a battery disconnection once across socket and push delivery',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const alert={id:'power',vehicleId:'bike',vehicleNumber:'HR1010',eventType:'BATTERY_DISCONNECTED',message:'Vehicle HR1010 main power has been disconnected.',occurredAt:new Date().toISOString()};
 publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);
 state.received!({request:{content:{data:{...alert,userId:'client'}}}});await vi.advanceTimersByTimeAsync(1);
 expect(state.speak).toHaveBeenCalledOnce();
 expect(state.speak.mock.calls[0][0]).toBe('Vehicle H R 1 0 1 0 main power has been disconnected.');
 expect(useNotificationStore.getState().alert?.eventType).toBe('BATTERY_DISCONNECTED');
});
it('stops voice immediately and rejects stale events and deliveries for another account',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const alert={id:'other',vehicleId:'bike',vehicleNumber:'AB12',eventType:'VEHICLE_STOPPED',message:'Vehicle AB12 has stopped.',occurredAt:new Date().toISOString()};
 state.received!({request:{content:{data:{...alert,userId:'foreign'}}}});await vi.advanceTimersByTimeAsync(1);
 publishMobileAlert({...alert,occurredAt:new Date(Date.now()-360000).toISOString()});await vi.advanceTimersByTimeAsync(1);
 expect(state.speak).not.toHaveBeenCalled();
 const previous=state.settings;state.settings={...previous,voiceAssistance:false};state.settingsListener!(state.settings,previous);
 expect(state.stop).toHaveBeenCalled();
 publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);expect(state.speak).not.toHaveBeenCalled();
});

it('rings, pops up and speaks each parking reminder once, with a short vehicle/radius warning',async()=>{
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const alert={id:'movement',vehicleId:'bike',vehicleNumber:'HR12AU6675',radius:50,eventType:'PARKING_MOVEMENT',message:'Long parking audit message with time and coordinates.',occurredAt:new Date().toISOString()};
 publishMobileAlert(alert);publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);
 expect(playParkingAlarm).toHaveBeenCalledOnce();expect(state.vibrate).toHaveBeenCalledOnce();
 expect(useNotificationStore.getState().alert?.id).toBe('movement');
 expect(state.speak.mock.calls[0][0]).toBe('Warning! Vehicle H R 1 2 A U 6 6 7 5 has moved more than 50 metres from its parking place. Please check your vehicle now.');
 // Simulate speech completing before the server's next interval event.
 state.speak.mock.calls[0][1].onDone();
 await vi.advanceTimersByTimeAsync(60000);
 publishMobileAlert({...alert,id:'reminder',eventType:'PARKING_REMINDER',occurredAt:new Date().toISOString()});await vi.advanceTimersByTimeAsync(1);
 expect(playParkingAlarm).toHaveBeenCalledTimes(2);expect(state.speak).toHaveBeenCalledTimes(2);
 expect(useNotificationStore.getState().alert?.id).toBe('reminder');
 state.received!({request:{content:{data:{...alert,id:'reminder',eventType:'PARKING_REMINDER',userId:'client',occurredAt:new Date().toISOString()}}}});await vi.advanceTimersByTimeAsync(1);
 expect(playParkingAlarm).toHaveBeenCalledTimes(2);expect(state.speak).toHaveBeenCalledTimes(2);
});

it('parking still speaks when sound is disabled and still pops up when voice is disabled',async()=>{
 state.settings.sound=false;stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const alert={id:'parking',vehicleId:'bike',vehicleNumber:'AB12',radius:30,eventType:'PARKING_REMINDER',message:'Parking reminder',occurredAt:new Date().toISOString()};
 publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);
 expect(playParkingAlarm).not.toHaveBeenCalled();expect(state.speak).toHaveBeenCalledOnce();
 const previous=state.settings;state.settings={...previous,voiceAssistance:false,sound:true};state.settingsListener!(state.settings,previous);
 publishMobileAlert({...alert,id:'next'});await vi.advanceTimersByTimeAsync(1);
 expect(playParkingAlarm).toHaveBeenCalledOnce();expect(state.speak).toHaveBeenCalledOnce();expect(useNotificationStore.getState().alert?.id).toBe('next');
});

it('audio playback errors do not swallow parking speech and alerts off blocks all presentation',async()=>{
 vi.mocked(playParkingAlarm).mockRejectedValueOnce(new Error('Audio unavailable'));
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 const alert={id:'parking-error',vehicleId:'bike',vehicleNumber:'AB12',radius:20,eventType:'PARKING_MOVEMENT',message:'Parking alert',occurredAt:new Date().toISOString()};
 publishMobileAlert(alert);await vi.advanceTimersByTimeAsync(1);expect(state.speak).toHaveBeenCalledOnce();expect(useNotificationStore.getState().alert?.id).toBe('parking-error');
 state.settings.alertNotification=false;publishMobileAlert({...alert,id:'muted'});await vi.advanceTimersByTimeAsync(1);
 expect(playParkingAlarm).toHaveBeenCalledOnce();expect(state.speak).toHaveBeenCalledOnce();expect(useNotificationStore.getState().alert?.id).toBe('parking-error');
});

it('does not speak a warning after it was acknowledged while the siren was playing',async()=>{
 let finish!:()=>void;vi.mocked(playParkingAlarm).mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
 stop=startNotificationRuntime();await vi.advanceTimersByTimeAsync(500);
 publishMobileAlert({id:'acknowledged',vehicleId:'bike',vehicleNumber:'AB12',radius:50,eventType:'PARKING_MOVEMENT',message:'Parking audit',occurredAt:new Date().toISOString()});await vi.advanceTimersByTimeAsync(1);
 useNotificationStore.getState().dismiss();finish();await vi.advanceTimersByTimeAsync(1);expect(state.speak).not.toHaveBeenCalled();
});
