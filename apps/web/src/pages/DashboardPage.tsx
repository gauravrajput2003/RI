import {AddressAttribution,AddressCaption} from '../features/dashboard/AddressAttribution';
import {DataDelayNote} from '../features/dashboard/DataDelayNote';
import {addressCaption,addressText} from '../lib/address';
import {useDeferredValue,useEffect,useMemo,useRef,useState} from 'react';
import {SearchableSelect} from '../components/ui/SearchableSelect';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Ban,Car,Clock3,Gauge,Minimize2,PauseCircle,PlayCircle,Search,Settings,Sparkles,WifiOff,X} from 'lucide-react';
import {FontAwesomeIcon} from '@fortawesome/react-fontawesome';
import {faArrowDownUpAcrossLine,faMaximize} from '@fortawesome/free-solid-svg-icons';
import {io} from 'socket.io-client';
import {api,errorMessage} from '../services/api/client';
import {claims,getTokens} from '../lib/auth';
import type {Envelope,FleetStatus,FleetVehicle,Owner} from '../types';
import {DataTable,type Column} from '../components/ui/DataTable';
import {StatePanel} from '../components/ui/StatePanel';
import {FleetMap} from '../features/map/MapSurface';
import {SelectedVehicleSummary} from '../features/dashboard/SelectedVehicleSummary';
import {FilterPill} from '../features/dashboard/FilterPill';
import {VehicleIcon} from '../features/vehicles/VehicleIcon';
import {PageFilterDrawer} from '../features/shell/PageFilterDrawer';
import {usePageFilterDrawer} from '../features/shell/pageFilterContext';
import {useCompactLayout} from '../lib/useCompactLayout';
import {dateTime,distanceKm,elapsedSince,fleetStatusLabel,speed} from '../lib/format';

const filters=[['ALL','All',Car],['OVERSPEED','Overspeed',Gauge],['RUNNING','Running',PlayCircle],['IDLE','Idle',Clock3],['STOPPED','Stopped',PauseCircle],['UNREACHABLE','Unreachable',WifiOff],['NEW','New',Sparkles],['INACTIVE','Inactive',Ban]] as const;
type FleetResponse=Envelope<FleetVehicle[]>&{counts:Record<FleetStatus,number>;pagination:{page:number;pageSize:number;total:number}};
type PanelMode='split'|'table'|'map';
const duration=(value:number|null)=>value==null?'00:00':`${Math.floor(value/3600).toString().padStart(2,'0')}:${Math.floor(value%3600/60).toString().padStart(2,'0')}`;
const km=(value:number|null)=>value==null?'0.0 km':`${Number(value).toFixed(1)} km`;

// Live dashboards must never substitute invented coordinates or addresses.
export function withDashboardPreviewTelemetry(vehicles:FleetVehicle[]):FleetVehicle[]{return vehicles;}

// A move beyond GPS drift keeps the saved address with its original timestamp.
const movedFar=(from:FleetVehicle,to:Partial<FleetVehicle>)=>distanceKm({latitude:from.latitude,longitude:from.longitude},{latitude:to.latitude??from.latitude,longitude:to.longitude??from.longitude})>0.15;
export function mergeDashboardTelemetry(vehicle:FleetVehicle,event:Partial<FleetVehicle>&{gps_valid?:boolean;gpsValid?:boolean;deviceId?:string;trackerTimestamp?:string|null;serverReceivedAt?:string}):FleetVehicle {
 const payload={...event,...(event.deviceId?{device_id:event.deviceId}:{}),...(event.trackerTimestamp!==undefined?{tracker_timestamp:event.trackerTimestamp}:{}),...(event.serverReceivedAt?{server_received_at:event.serverReceivedAt}: {})};
 if(payload.device_id && vehicle.device_id && payload.device_id!==vehicle.device_id)return vehicle;
 if(payload.tracker_timestamp && vehicle.tracker_timestamp && Date.parse(payload.tracker_timestamp)<Date.parse(vehicle.tracker_timestamp))return vehicle;
 const hasBadCoordinates=typeof payload.latitude==='number'&&typeof payload.longitude==='number'&&
  (Math.abs(payload.latitude)>90||Math.abs(payload.longitude)>180||(payload.latitude===0&&payload.longitude===0));
 const valid=hasBadCoordinates?false:payload.gps_valid??payload.gpsValid;
 const usable=valid===false?Object.fromEntries(Object.entries(payload).filter(([key])=>!['latitude','longitude','tracker_timestamp','server_received_at','gps_valid',...(payload.address_source?[]:['address','address_attribution'])].includes(key))):payload;
 const next={...vehicle,...usable,...(Object.hasOwn(payload,'current_speed')?{speed:payload.current_speed as number|null}:{})};
 if(!payload.address?.trim()&&vehicle.address?.trim()&&vehicle.address_source!=='unavailable'){
  const lastKnown=vehicle.address_source!=='cell'&&(valid===false||movedFar(vehicle,payload));
  next.address=vehicle.address;
  next.address_attribution=vehicle.address_attribution;
  next.address_source=lastKnown?'last_known':vehicle.address_source;
  next.address_label=lastKnown?'Last known location':vehicle.address_label;
  next.address_at=lastKnown?(vehicle.address_at??vehicle.tracker_timestamp??vehicle.server_received_at):vehicle.address_at;
 }
 return next;
}

export function DashboardPage(){
 const compact=useCompactLayout();
 const role=claims()?.role;
 const issuance=useQuery({queryKey:['monthly-issuance'],enabled:role==='SUPER_ADMIN',queryFn:async()=>(await api.get<Envelope<{monthly_target:string;issued:string;enforce_hard_cap:boolean}>>('/issuance-settings')).data.data,refetchInterval:30000});
 const manager=role==='ADMIN'||role==='SUPER_ADMIN';
 const [status,setStatus]=useState<FleetStatus>('ALL');
 const [search,setSearch]=useState('');
 const [page,setPage]=useState(1);
 const [selected,setSelected]=useState<string|null>(null);
 const [mapPopupOpen,setMapPopupOpen]=useState(false);
 const [summaryOpen,setSummaryOpen]=useState(false);
 const [panelMode,setPanelMode]=useState<PanelMode>('split');
 const [mapSettings,setMapSettings]=useState(false);
 const [mapType,setMapType]=useState<'street'|'satellite'>('street');
 const [clientDraft,setClientDraft]=useState('');
 const [clientId,setClientId]=useState('');
 const [splitPercent,setSplitPercent]=useState(48);
 const [resizing,setResizing]=useState(false);
 const [now,setNow]=useState(Date.now);
 const workspaceRef=useRef<HTMLDivElement>(null);
 const deferred=useDeferredValue(search);
 const client=useQueryClient();
 const pageFilter=usePageFilterDrawer();

 useEffect(()=>setPage(1),[status,deferred,clientId]);
 useEffect(()=>{
  const timer=window.setInterval(()=>setNow(Date.now()),15000);
  return()=>window.clearInterval(timer);
 },[]);
 const clients=useQuery({queryKey:['dashboard-client-options'],enabled:manager,queryFn:async()=>(await api.get<Envelope<(Owner&{owner_id?:string})[]>>('/client-options')).data.data});
 const query=useQuery({queryKey:['fleet',status,deferred,page,clientId],refetchInterval:15000,queryFn:async()=>{const {data}=await api.get<FleetResponse>('/dashboard/vehicles',{params:{status,search:deferred,page,pageSize:25,clientId:clientId||undefined}});return data}});
 useEffect(()=>{const token=getTokens()?.accessToken;if(!token)return;const base=(import.meta.env.VITE_SOCKET_URL||import.meta.env.VITE_API_URL||'http://localhost:3000').replace(/\/api\/v1\/?$/,'');const socket=io(base,{auth:{token},transports:['websocket']});let refresh:number|undefined;
 socket.on('vehicle:status',()=>{
  if(refresh!==undefined)return;
  refresh=window.setTimeout(()=>{refresh=undefined;void client.invalidateQueries({queryKey:['fleet']},{cancelRefetch:false});},150);
 });
 socket.on('vehicle:location',(payload:Partial<FleetVehicle>&{vehicleId?:string;gps_valid?:boolean})=>{client.setQueriesData<FleetResponse>({queryKey:['fleet']},old=>old?{...old,data:old.data.map(vehicle=>vehicle.id===(payload.vehicleId||payload.id)?mergeDashboardTelemetry(vehicle,payload):vehicle)}:old)});return()=>{window.clearTimeout(refresh);socket.disconnect()}},[client]);
 useEffect(()=>{if(!resizing)return;const move=(event:PointerEvent)=>{const bounds=workspaceRef.current?.getBoundingClientRect();if(!bounds)return;setSplitPercent(Math.max(30,Math.min(70,((event.clientX-bounds.left)/bounds.width)*100)))};const stop=()=>setResizing(false);window.addEventListener('pointermove',move);window.addEventListener('pointerup',stop,{once:true});return()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',stop)}},[resizing]);

 const effectiveMode=compact?(panelMode==='map'?'map':'table'):panelMode;
 const apiRows=query.data?.data;
 const rows=useMemo(()=>withDashboardPreviewTelemetry(apiRows||[]),[apiRows]);
 const chosen=rows.find(vehicle=>vehicle.id===selected)||null;
 useEffect(()=>{if(selected&&apiRows&&!apiRows.some(vehicle=>vehicle.id===selected&&vehicle.latitude!=null&&vehicle.longitude!=null)){setSelected(null);setMapPopupOpen(false);setSummaryOpen(false)}},[apiRows,selected]);
 const columns=useMemo<Column<FleetVehicle>[]>(()=>[
  {key:'sn',label:'SN',render:(_,index)=>(page-1)*25+index+1},
  {key:'status',label:'Status',sortValue:row=>fleetStatusLabel(row.fleet_status),render:row=><div className="dashboard-row-status"><span aria-hidden="true"><VehicleIcon type={row.vehicle_type} state={row.fleet_status} size="lg"/></span><span>{row.fleet_status==='STOPPED'&&row.gps_stale&&row.last_gps_at?`Parked, last GPS ${dateTime(row.last_gps_at)}`:fleetStatusLabel(row.fleet_status)}</span></div>},
  {key:'vehicle',label:'Vehicle',sortValue:row=>row.vehicle_number,render:row=><div className="vehicle-identity"><strong>{row.vehicle_number}</strong>{(row.alias||row.vehicle_type)&&<span>{row.alias||row.vehicle_type}</span>}</div>},
  {key:'speed',label:'Speed',sortValue:row=>row.speed,render:row=>speed(row.speed)},
  {key:'gps',label:'GPS',sortValue:row=>row.tracker_timestamp,render:row=><span>{dateTime(row.tracker_timestamp)}<DataDelayNote vehicle={row}/></span>},
  {key:'since',label:'Since',sortValue:row=>row.status_since_at?now-Date.parse(row.status_since_at):null,render:row=>elapsedSince(row.status_since_at,now)},
  {key:'todayKm',label:'TodayKm',sortValue:row=>row.today_distance_km,render:row=>km(row.today_distance_km)},
  {key:'todayDuration',label:'TodayDu',sortValue:row=>row.today_running_seconds,render:row=>duration(row.today_running_seconds)},
  {key:'address',label:'Address',sortValue:row=>row.address,render:row=><span>{addressText(row)}<AddressCaption value={addressCaption(row)}/><AddressAttribution value={row.address_attribution}/></span>},
 ],[page,now]);


 return <section className={`page dashboard-page dashboard-mode-${effectiveMode} ${chosen&&summaryOpen?'has-selected':''}`}>
 {role==='SUPER_ADMIN'&&issuance.data&&<div className="dashboard-issuance" role="status">Monthly issuance: <strong>{Number(issuance.data.issued).toLocaleString()} / {Number(issuance.data.monthly_target).toLocaleString()} coins</strong><span>{issuance.data.enforce_hard_cap?'Monthly cap enabled':'Reporting target'}</span></div>}
  <div className="status-grid">{filters.map(([key,label,Icon])=><FilterPill key={key} status={key} label={label} count={query.data?.counts?.[key]} icon={Icon} active={status===key} onClick={()=>setStatus(key)}/>)}</div>
  {compact&&<div className="dashboard-panel-switch" role="group" aria-label="Fleet view"><button type="button" aria-pressed={effectiveMode==='table'} onClick={()=>setPanelMode('table')}>Vehicle list</button><button type="button" aria-pressed={effectiveMode==='map'} onClick={()=>setPanelMode('map')}>Map</button></div>}
  <div ref={workspaceRef} className={`dashboard-workspace mode-${effectiveMode}`} style={effectiveMode==='split'?{gridTemplateColumns:`minmax(0,${splitPercent}fr) 8px minmax(0,${100-splitPercent}fr)`}:undefined}>
   <section className="fleet-panel">
    <div className="panel-toolbar">
     <label className="search-box"><Search/><input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search vehicle or alias" aria-label="Search vehicles"/>{search&&<button onClick={()=>setSearch('')} aria-label="Clear search"><X/></button>}</label>
     <div className="panel-tools">
      <button type="button" className="panel-tool" aria-label={panelMode==='table'?'Exit table fullscreen':'Table fullscreen'} title={panelMode==='table'?'Exit Table Fullscreen':'Table Fullscreen'} aria-pressed={panelMode==='table'} onClick={()=>setPanelMode(value=>value==='table'?'split':'table')}>{panelMode==='table'?<Minimize2/>:<FontAwesomeIcon icon={faMaximize}/>}</button>
     </div>
    </div>
    {query.isLoading?<StatePanel kind="loading" title="Loading authorized fleet"/>:query.isError?<StatePanel kind="error" title="Fleet data unavailable" detail={errorMessage(query.error)} onRetry={()=>query.refetch()}/>:!rows.length?<StatePanel kind="empty" title="No vehicles found" detail="Try another status or search term."/>:<><DataTable unsortedIcon={<FontAwesomeIcon icon={faArrowDownUpAcrossLine}/>} columns={columns} rows={rows} selected={selected} onSelect={row=>{setSelected(row.id);setMapPopupOpen(false);setSummaryOpen(true)}}/><div className="pagination dashboard-pagination"><span>Showing {(page-1)*25+1} to {Math.min(page*25,query.data?.pagination.total||0)} of {query.data?.pagination.total||0} entries</span><div><button disabled={page===1} onClick={()=>setPage(value=>value-1)}>Previous</button><button disabled={page*25>=(query.data?.pagination.total||0)} onClick={()=>setPage(value=>value+1)}>Next</button></div></div></>}
   </section>
   <button type="button" className="dashboard-resizer" role="separator" aria-label="Resize table and map" aria-orientation="vertical" aria-valuemin={30} aria-valuemax={70} aria-valuenow={Math.round(splitPercent)} onPointerDown={()=>setResizing(true)} onKeyDown={event=>{if(event.key==='ArrowLeft')setSplitPercent(value=>Math.max(30,value-2));if(event.key==='ArrowRight')setSplitPercent(value=>Math.min(70,value+2))}}/>
   <section className="map-panel">
    <FleetMap vehicles={rows} selectedId={selected} showPopup={mapPopupOpen} onPopupClose={()=>setMapPopupOpen(false)} onSelect={id=>{if(id!==null){setSelected(id);setSummaryOpen(true)}setMapPopupOpen(id!==null)}} mapType={mapType} now={now}/>
    <div className="dashboard-map-tools"><button type="button" aria-label={panelMode==='map'?'Exit map fullscreen':'Map fullscreen'} title={panelMode==='map'?'Exit Map Fullscreen':'Map Fullscreen'} aria-pressed={panelMode==='map'} onClick={()=>setPanelMode(value=>value==='map'?'split':'map')}>{panelMode==='map'?<Minimize2/>:<FontAwesomeIcon icon={faMaximize}/>}</button><button type="button" aria-label="Map settings" title="Map settings" aria-expanded={mapSettings} onClick={()=>setMapSettings(value=>!value)}><Settings/></button>{mapSettings&&<div className="dashboard-layer-menu"><label><input type="checkbox" role="switch" aria-label="Satellite" checked={mapType==='satellite'} onChange={event=>setMapType(event.target.checked?'satellite':'street')}/><span>Satellite</span></label></div>}</div>

   </section>
  </div>
  {chosen&&summaryOpen&&<SelectedVehicleSummary vehicle={chosen} now={now} onClose={()=>setSummaryOpen(false)}/>}
  {manager&&<PageFilterDrawer title="Client" ariaLabel="Dashboard filters">
   <label>Client<SearchableSelect aria-label="Client" placeholder="Select Client" value={clientDraft} onChange={setClientDraft} isClearable options={(clients.data??[]).map(owner=>({value:owner.id,label:owner.name||owner.username||owner.email}))}/></label>
   <button className="button" type="button" onClick={()=>{setClientId(clientDraft);pageFilter.close()}}>Search</button>
  </PageFilterDrawer>}
 </section>;
}
