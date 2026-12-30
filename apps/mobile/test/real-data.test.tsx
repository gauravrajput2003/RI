import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Vehicles from '../app/(app)/vehicles';
import Profile from '../app/(app)/profile';
import Subscription from '../app/(app)/subscription';
import { vehicleDetails } from '../features/profile/vehicle-details';
import { demoVehicleDetails } from '../features/demo/data';
import {router} from 'expo-router';
const boundary=vi.hoisted(()=>({demoMode:false,params:{} as {mode?:string},vehicles:{data:{data:[] as unknown[]} as {data:unknown[]}|undefined,isLoading:false,isError:false,refetch:vi.fn()},subscriptions:{data:[] as unknown[],isLoading:false,isError:false,refetch:vi.fn()}}));
vi.mock('../constants/config',()=>({config:boundary}));
vi.mock('../features/vehicles/queries',()=>({useVehicles:()=>boundary.vehicles}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>boundary.subscriptions}));
vi.mock('../services/api/auth',()=>({logout:vi.fn()}));
vi.mock('../services/api/mobile',()=>({useAccount:()=>({data:undefined,isError:false,isLoading:false}),mobileMessage:()=>'',requireOnline:vi.fn()}));
vi.mock('../services/api/client',()=>({api:{post:vi.fn()}}));
vi.mock('../store/authStore',()=>({useAuthStore:{getState:()=>({setTokens:vi.fn()})}}));
vi.mock('../components/fleet/VehicleActions',()=>({VehicleActions:()=>null}));
vi.mock('../components/fleet/ShareSheet',()=>({ShareSheet:()=>null}));
vi.mock('../services/api/subscriptions',()=>({getSubscriptions:vi.fn()}));
vi.mock('expo-router',()=>({router:{push:vi.fn(),back:vi.fn(),replace:vi.fn()},useLocalSearchParams:()=>boundary.params}));
vi.mock('@expo/vector-icons',()=>({Feather:'Icon',MaterialCommunityIcons:'Icon',FontAwesome6:'Icon'}));
vi.mock('../components/fleet/VehicleVisual',()=>({VehicleVisual:'VehicleVisual'}));
vi.mock('../components/fleet/Sheet',()=>({NoticeSheet:()=>null}));
vi.mock('react-native',async()=>{
  const {createElement}=await import('react');
  return {Text:'Text',View:'View',ScrollView:'ScrollView',Pressable:'Pressable',TextInput:'TextInput',ActivityIndicator:'ActivityIndicator',StyleSheet:{create:(s:unknown)=>s},
    FlatList:({data,renderItem,ListEmptyComponent}:{data:{id:string}[];renderItem:(p:{item:{id:string}})=>React.ReactNode;ListEmptyComponent:React.ReactNode})=>createElement('List',{},data.length?data.map(item=>createElement('Row',{key:item.id},renderItem({item}))):ListEmptyComponent)};
});
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
async function render(component:React.ReactElement){let tree!:ReactTestRenderer;await act(async()=>{tree=create(component)});const result=JSON.stringify(tree.toJSON());await act(async()=>tree.unmount());return result}
beforeEach(()=>{boundary.params={};boundary.demoMode=false;boundary.vehicles.data={data:[]};boundary.vehicles.isLoading=false;boundary.vehicles.isError=false;boundary.subscriptions.data=[];boundary.subscriptions.isLoading=false;boundary.subscriptions.isError=false});
describe('real-mode user-facing data',()=>{
  it('passes each latest server status to list artwork and opens history directly in playback mode',async()=>{
    const base={vehicle_number:'REAL-BIKE',alias:null,odometer:null,vehicle_type:'Bike',active:true,status_checked_at:'2026-10-14T05:00:00Z'};
    boundary.vehicles.data={data:[
      {...base,id:'running-test',state:'STOPPED',latestLocation:{state:'MOVING',current_speed:15,server_received_at:'2026-10-14T05:01:00Z',status_checked_at:'2026-10-14T05:01:00Z'}},
      {...base,id:'idle-test',state:'IDLE'},
      {...base,id:'stopped-test',state:'STOPPED'},
      {...base,id:'offline-test',state:'OFFLINE'},
    ]};
    boundary.params={mode:'playback'};let tree!:ReactTestRenderer;
    await act(async()=>{tree=create(<Vehicles/>);});
    const visuals=tree.root.findAllByType('VehicleVisual' as React.ElementType);
    expect(visuals.map(item=>item.props.state)).toEqual(['MOVING','IDLE','STOPPED','OFFLINE']);
    const selection=tree.root.findAllByProps({accessibilityLabel:'Playback for REAL-BIKE'})[0];
    await act(async()=>selection.props.onPress());
    expect(router.push).toHaveBeenCalledWith({pathname:'/(app)/playback',params:{vehicleId:'running-test',vehicleNumber:'REAL-BIKE'}});
    await act(async()=>tree.unmount());
  });
  it('preserves the assigned web vehicle type when selecting mobile list artwork',()=>{
    for(const [type,visual] of [['Scooty','scooter'],['Motor bike','bike'],['Truck','truck'],['Bus','bus'],['Car','car'],['Van','van']] as const){
      expect(vehicleDetails([{id:'real',vehicle_number:'REAL',alias:null,odometer:null,vehicle_type:type,active:true}],false)[0].visual).toBe(visual);
    }
  });
  it('keeps an empty fleet empty and never mixes demo fields into real records',async()=>{
    expect(await render(<Vehicles/>)).toContain('No vehicles available');
    const real={id:'real',vehicle_number:'REAL-ONE',alias:null,odometer:null,vehicle_type:null,active:true};
    expect(vehicleDetails([real],false)[0]).toMatchObject({speed:null,overspeed:null,mileage:null,odometer:null,alias:'',timestamp:'Unavailable',subscriptionStart:'Unavailable'});
    boundary.vehicles.data={data:[real]};const screen=await render(<Vehicles/>);
    expect(screen).toContain('REAL-ONE');for(const demo of demoVehicleDetails){expect(screen).not.toContain(demo.vehicle_number);expect(screen).not.toContain(demo.subscriptionDue)}
  });
  it('shows real loading and error states instead of preview vehicles',async()=>{
    boundary.vehicles.data=undefined;boundary.vehicles.isLoading=true;expect(await render(<Vehicles/>)).toContain('Loading vehicles');
    boundary.vehicles.isLoading=false;boundary.vehicles.isError=true;expect(await render(<Vehicles/>)).toContain('Unable to load vehicles');
  });
  it('shows unavailable profile identity in real mode and sample identity only in demo mode',async()=>{
    const screen=await render(<Profile/>);expect(screen).toContain('Profile unavailable');expect(screen).not.toContain('HUNAR');expect(screen).not.toContain('poobun');
    boundary.demoMode=true;expect(await render(<Profile/>)).toContain('HUNAR SMART WORLD');
  });
  it('renders real vehicle billing dates as calendar dates and labels unset dates',async()=>{
    expect(await render(<Subscription/>)).toContain('No vehicles on this account');
    boundary.subscriptions.data=[{id:'s',vehicle_number:'REAL-ONE',billing_start:'2025-06-10',billing_due:null}];
    const screen=await render(<Subscription/>);expect(screen).toContain('REAL-ONE');expect(screen).toContain('10-06-2025');expect(screen).toContain('Not set');expect(screen).not.toContain('HR12');
    Object.assign(boundary.subscriptions,{data:undefined});
    boundary.subscriptions.isError=true;expect(await render(<Subscription/>)).toContain('Subscriptions unavailable');
  });
  it('retains explicitly selected demo vehicles/subscriptions',async()=>{
    boundary.demoMode=true;expect(await render(<Vehicles/>)).toContain('HR12S1010');expect(await render(<Subscription/>)).toContain('03-08-2027');
  });
});
