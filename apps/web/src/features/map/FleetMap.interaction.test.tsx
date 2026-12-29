import '@testing-library/jest-dom/vitest';
import {useState} from 'react';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import type {FleetVehicle} from '../../types';
import {dateTime} from '../../lib/format';
import {FleetMap} from './MapSurface';
import L from 'leaflet';

const vehicle={id:'first',vehicle_number:'HR12AU6674',vehicle_type:'car',fleet_status:'STOPPED',latitude:28.868,longitude:76.5942,speed:0,today_distance_km:66.25,status_since_at:'2026-10-13T08:02:39Z',server_received_at:'2026-10-13T11:02:36Z',address:'Rohtak Jhajjar Rd',address_source:'cell',address_attribution:'OpenCellID'} as FleetVehicle;
const second={...vehicle,id:'second',vehicle_number:vehicle.vehicle_number,latitude:28.869,speed:45,today_distance_km:null,address:null};
function Fleet({vehicles=[vehicle,second]}:{vehicles?:FleetVehicle[]}){
 const [selected,setSelected]=useState<string|null>(null);
 return <FleetMap vehicles={vehicles} selectedId={selected} onSelect={setSelected}/>;
}
afterEach(()=>{cleanup();vi.restoreAllMocks()});

it('shows GPS age and time alongside the location and changes the label once the fix is stale',()=>{
 const gpsTime='2026-10-13T11:00:00Z';
 const now=Date.parse('2026-10-13T11:02:00Z');
 const point={...vehicle,address:null,tracker_timestamp:gpsTime,server_received_at:new Date(now).toISOString()};
 const {rerender}=render(<FleetMap vehicles={[point]} selectedId={point.id} onSelect={()=>{}} now={now-1}/>);
 expect(screen.getByText('Location')).toBeInTheDocument();
 expect(screen.getByText('1 min ago')).toBeInTheDocument();
 expect(screen.queryByText('Last known location')).not.toBeInTheDocument();
 rerender(<FleetMap vehicles={[point]} selectedId={point.id} onSelect={()=>{}} now={now}/>);
 const location=screen.getByText('Last known location').parentElement!;
 expect(location).toHaveTextContent('28.86800, 76.59420');
 const lastFix=screen.getByText('Last Update').parentElement!;
 expect(location.nextElementSibling).toBe(lastFix);
 expect(lastFix).toHaveTextContent('2 min ago');
 expect(lastFix.querySelector('time')).toHaveAttribute('datetime',gpsTime);
 expect(lastFix).toHaveTextContent(dateTime(gpsTime));
 expect(screen.queryByRole('note')).not.toBeInTheDocument();
});

it('closes only the map popup when a separate close handler is provided',()=>{
 const onSelect=vi.fn(),onPopupClose=vi.fn();
 render(<FleetMap vehicles={[vehicle]} selectedId={vehicle.id} showPopup onSelect={onSelect} onPopupClose={onPopupClose}/>);
 fireEvent.click(screen.getByRole('button',{name:'Close vehicle details'}));
 expect(onPopupClose).toHaveBeenCalledOnce();
 expect(onSelect).not.toHaveBeenCalled();
});

it('updates a dashboard marker in place with its position, heading and backend status',()=>{
 const setPosition=vi.spyOn(L.Marker.prototype,'setLatLng');
 const setIcon=vi.spyOn(L.Marker.prototype,'setIcon');
 const addMarker=vi.spyOn(L.Marker.prototype,'addTo');
 const {container,rerender}=render(<Fleet vehicles={[{...vehicle,vehicle_type:'Bike',course:0}]}/>);
 const initialAdds=addMarker.mock.calls.length;
 expect(container.querySelector('.leaflet-marker-icon svg')).toHaveAttribute('viewBox','0 0 1086 1448');
 expect(container.querySelector('.leaflet-marker-icon')?.innerHTML).toContain('#DC2626');
 setPosition.mockClear();setIcon.mockClear();
 rerender(<Fleet vehicles={[{...vehicle,vehicle_type:'Bike',latitude:28.87,longitude:76.6,fleet_status:'RUNNING',course:90}]}/>);
 expect(setPosition).toHaveBeenCalledWith([28.87,76.6]);
 expect(setIcon).toHaveBeenCalled();
 expect(addMarker.mock.calls.length).toBe(initialAdds);
 expect(container.querySelector('.leaflet-marker-icon')?.innerHTML).toContain('rotate(90deg)');
 expect(container.querySelector('.leaflet-marker-icon')?.innerHTML).toContain('#16A34A');
 const image=container.querySelector('.leaflet-marker-icon image');
 setIcon.mockClear();
 rerender(<Fleet vehicles={[{...vehicle,vehicle_type:'Bike',latitude:28.871,longitude:76.6,fleet_status:'RUNNING',course:145}]}/>);
 expect(setIcon).not.toHaveBeenCalled();
 expect(container.querySelector('.leaflet-marker-icon image')).toBe(image);
 expect(container.querySelector('.leaflet-marker-icon')?.innerHTML).toContain('rotate(145deg)');
});

it('uses actual Leaflet clicks to select by ID, persist, switch, toggle, and close without hover selection',()=>{
 const {container}=render(<Fleet/>);
 const markers=()=>container.querySelectorAll('.leaflet-marker-icon');
 fireEvent.mouseOver(markers()[0]);
 expect(screen.queryByRole('article')).not.toBeInTheDocument();
 fireEvent.click(markers()[0]);
 let popup=screen.getByRole('article');
 expect(within(popup).getByText('0 km/h')).toBeInTheDocument();
 fireEvent.mouseOut(markers()[0]);
 expect(screen.getByRole('article')).toBe(popup);
 fireEvent.mouseOver(markers()[1]);
 expect(within(popup).getByText('0 km/h')).toBeInTheDocument();
 fireEvent.click(popup);
 expect(screen.getByRole('article')).toBe(popup);
 fireEvent.click(markers()[1]);
 popup=screen.getByRole('article');
 expect(within(popup).getByText('45 km/h')).toBeInTheDocument();
 expect(within(popup).queryByText('0 km/h')).not.toBeInTheDocument();
 fireEvent.click(markers()[1]);
 expect(screen.queryByRole('article')).not.toBeInTheDocument();
 fireEvent.click(markers()[0]);
 fireEvent.click(screen.getByRole('button',{name:'Close vehicle details'}));
 expect(screen.queryByRole('article')).not.toBeInTheDocument();
});

it('shows the supplied location and address separately with the compact metric rows',()=>{
 const {container,rerender}=render(<Fleet/>);
 fireEvent.click(container.querySelectorAll('.leaflet-marker-icon')[0]);
 const popup=screen.getByRole('article');
 for(const [label,asset] of [['Speed','speed'],['Distance today','km'],['Vehicle status','status'],['Since','since'],['Location','location'],['Last Update','time'],['Address','address']]){
  expect(within(popup).getByText(label).parentElement?.querySelector('img')).toHaveAttribute('src',`/assets/Map/${asset}.png`);
 }
 for(const value of ['66.3 km','Stopped','Rohtak Jhajjar Rd','Location time unavailable'])expect(within(popup).getByText(value)).toBeInTheDocument();
 expect(within(popup).getByText('Location').parentElement).toHaveTextContent('28.86800, 76.59420');
 expect(within(popup).getByText('Address').parentElement).toHaveTextContent('Rohtak Jhajjar Rd');
 rerender(<Fleet vehicles={[{...vehicle,address:null,speed:17,latitude:28.87},second]}/>);
 expect(within(screen.getByRole('article')).getByText('17 km/h')).toBeInTheDocument();
 expect(within(screen.getByRole('article')).getByText('28.87000, 76.59420')).toBeInTheDocument();
 rerender(<Fleet vehicles={[second]}/>);
 expect(screen.queryByRole('article')).not.toBeInTheDocument();
});

it('shows 0 for missing numeric telemetry and hides a popup when its GPS becomes unavailable',()=>{
 const {container,rerender}=render(<Fleet vehicles={[{...vehicle,speed:null,today_distance_km:null,status_since_at:null,server_received_at:null,address:null}]}/>);
 fireEvent.click(container.querySelector('.leaflet-marker-icon')!);
 let popup=screen.getByRole('article');
 expect(within(popup).getByText('28.86800, 76.59420')).toBeInTheDocument();
 expect(within(popup).getByText('0.0 km')).toBeInTheDocument();expect(within(popup).getByText('0 km/h')).toBeInTheDocument();
 rerender(<Fleet vehicles={[{...vehicle,today_distance_km:0}]}/>);
 popup=screen.getByRole('article');
 expect(within(popup).getByText('0.0 km')).toBeInTheDocument();
 rerender(<Fleet vehicles={[{...vehicle,latitude:null,longitude:null}]}/>);
 expect(screen.queryByRole('article')).not.toBeInTheDocument();
});

it('keeps table selection separate from popup opening and lets the first marker click open that selected vehicle',()=>{
 const onSelect=vi.fn();
 const {container,rerender}=render(<FleetMap vehicles={[vehicle]} selectedId={vehicle.id} showPopup={false} onSelect={onSelect}/>);
 expect(screen.queryByRole('article')).not.toBeInTheDocument();
 fireEvent.click(container.querySelector('.leaflet-marker-icon')!);
 expect(onSelect).toHaveBeenCalledWith(vehicle.id);
 rerender(<FleetMap vehicles={[vehicle]} selectedId={vehicle.id} showPopup onSelect={onSelect}/>);
 expect(screen.getByRole('article')).toBeInTheDocument();
});
