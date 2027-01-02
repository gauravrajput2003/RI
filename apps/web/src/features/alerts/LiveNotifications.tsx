import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Bell,Volume2,VolumeX,X} from 'lucide-react';
import {Link} from 'react-router-dom';
import {io} from 'socket.io-client';
import {getTokens} from '../../lib/auth';

type LiveAlert={id:string;message:string;eventType?:string;vehicleNumber?:string};
const motionTypes=new Set(['VEHICLE_RUNNING','VEHICLE_IDLE','VEHICLE_STOPPED','VEHICLE_UNREACHABLE','BATTERY_DISCONNECTED']);
function chime(context:AudioContext){
  const tone=context.createOscillator(),gain=context.createGain(),now=context.currentTime;
  tone.frequency.value=880;
  gain.gain.setValueAtTime(0.15,now);
  gain.gain.exponentialRampToValueAtTime(0.001,now+0.2);
  tone.connect(gain).connect(context.destination);
  tone.start(now);
  tone.stop(now+0.2);
}
const subscribeToSession=(notify:()=>void)=>{
  window.addEventListener('fleet-session',notify);
  return ()=>window.removeEventListener('fleet-session',notify);
};
const accessToken=()=>getTokens()?.accessToken??'';

function speak(text:string){
  const utterance=new SpeechSynthesisUtterance(text);
  utterance.lang='en-IN';
  utterance.rate=0.9;
  window.speechSynthesis.speak(utterance);
}

export function LiveNotifications(){
  const token=useSyncExternalStore(subscribeToSession,accessToken);
  const cache=useQueryClient();
  const [open,setOpen]=useState(false);
  const [unread,setUnread]=useState(false);
  const [voice,setVoice]=useState(false);
  const [recent,setRecent]=useState<LiveAlert[]>([]);
  const [toasts,setToasts]=useState<LiveAlert[]>([]);
  const voiceEnabled=useRef(false);
  const audio=useRef<AudioContext|null>(null);
  const seen=useRef(new Set<string>());
  const toastTimers=useRef(new Map<string,number>());
  const historyTimer=useRef<number|undefined>(undefined);
  const speechAvailable=typeof window.speechSynthesis!=='undefined'&&typeof window.SpeechSynthesisUtterance==='function';

  useEffect(()=>{
    const timers=toastTimers.current;
    return ()=>{
      for(const timer of timers.values())window.clearTimeout(timer);
      timers.clear();
      window.clearTimeout(historyTimer.current);
      historyTimer.current=undefined;
      if(voiceEnabled.current)window.speechSynthesis.cancel();
      void audio.current?.close();
      audio.current=null;
    };
  },[]);

  useEffect(()=>{
    if(!token)return;
    const base=(import.meta.env.VITE_SOCKET_URL||import.meta.env.VITE_API_URL||'http://localhost:3000').replace(/\/api\/v1\/?$/,'');
    const socket=io(base,{auth:{token},transports:['websocket']});
    const receive=(payload:unknown)=>{
      if(!payload||typeof payload!=='object')return;
      const {id,message,eventType,vehicleNumber}=payload as Partial<LiveAlert>;
      if(typeof id!=='string'||!id||typeof message!=='string'||!message||seen.current.has(id))return;
      seen.current.add(id);
      if(seen.current.size>128)seen.current.delete(seen.current.values().next().value!);
      const alert={id,message,eventType,vehicleNumber};
      setRecent(alerts=>[alert,...alerts].slice(0,20));
      setToasts(alerts=>[alert,...alerts].slice(0,3));
      setUnread(true);
      const timer=window.setTimeout(()=>{
        toastTimers.current.delete(id);
        setToasts(alerts=>alerts.filter(item=>item.id!==id));
      },8000);
      toastTimers.current.set(id,timer);
      if(historyTimer.current===undefined)historyTimer.current=window.setTimeout(()=>{
        historyTimer.current=undefined;
        void cache.invalidateQueries({queryKey:['notifications']},{cancelRefetch:false});
      },750);
      if(voiceEnabled.current&&eventType&&motionTypes.has(eventType)){
        if(audio.current?.state==='running')chime(audio.current);
        const spoken=typeof vehicleNumber==='string'&&vehicleNumber
          ? message.replace(vehicleNumber,vehicleNumber.replace(/\s/g,'').split('').join(' ')) : message;
        speak(spoken);
      }
    };
    socket.on('notification:new',receive);
    return ()=>{socket.off('notification:new',receive);socket.disconnect();};
  },[token,cache]);

  function dismissToast(id:string){
    window.clearTimeout(toastTimers.current.get(id));
    toastTimers.current.delete(id);
    setToasts(alerts=>alerts.filter(item=>item.id!==id));
  }

  function toggleVoice(){
    voiceEnabled.current=!voiceEnabled.current;
    setVoice(voiceEnabled.current);
    if(voiceEnabled.current){
      if(window.AudioContext){
        audio.current??=new AudioContext();
        void audio.current.resume().catch(()=>{});
      }
      speak('Vehicle voice alerts enabled.');
    }
    else window.speechSynthesis.cancel();
  }

  return <div className="live-notifications" onKeyDown={event=>{if(event.key==='Escape')setOpen(false);}}>
    <button type="button" className="header-tool" aria-label={unread?'Notifications, new alerts':'Notifications'}
      aria-expanded={open} aria-controls="live-notifications-panel" onClick={()=>{setOpen(value=>!value);setUnread(false);}}>
      <Bell aria-hidden="true"/>{unread&&<span className="live-notifications-dot" aria-hidden="true"/>}
    </button>
    {open&&<section id="live-notifications-panel" className="live-notifications-panel" aria-label="Recent notifications">
      <div className="live-notifications-header">
        <strong>Notifications</strong>
        {speechAvailable&&<button type="button" aria-pressed={voice} className="live-notifications-voice" onClick={toggleVoice}>
          {voice?<Volume2 size={16} aria-hidden="true"/>:<VolumeX size={16} aria-hidden="true"/>} Voice alerts
        </button>}
      </div>
      {recent.length?<ul>{recent.map(alert=><li key={alert.id}>{alert.message}</li>)}</ul>:<p>No live notifications yet.</p>}
      <Link to="/alerts/notifications" onClick={()=>setOpen(false)}>Notification history</Link>
    </section>}
    <div className="live-alert-stack" role="status" aria-live="polite" aria-relevant="additions">
      {toasts.map(alert=><aside className="live-alert-toast" key={alert.id}>
        <Bell size={18} aria-hidden="true"/><span>{alert.message}</span>
        <button type="button" aria-label="Dismiss notification" onClick={()=>dismissToast(alert.id)}><X size={18}/></button>
      </aside>)}
    </div>
  </div>;
}
