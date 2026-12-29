import {useMemo} from 'react';
import {PanResponder,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {Feather,FontAwesome6,MaterialCommunityIcons} from '@expo/vector-icons';
import {SvgXml} from 'react-native-svg';
import type {LiveMapData} from '../../../../packages/shared-types/src/live-map';
import {STATUS_COLORS,type IconStatus} from '../../utils/vehicleIcons';
import {ReportDots} from '../../components/fleet/BottomTabs';
const km=(value?:number|null)=>`${Number((value??0).toFixed(2))} Km`;
const speedLabel=(value?:number|null)=>`${Number((value??0).toFixed(1))} km/h`;
function duration(value?:number|null){
 const seconds=value??0;
 return seconds>0&&seconds<60?`${Math.floor(seconds)} sec`:`${Math.floor(seconds/3600).toString().padStart(2,'0')}:${Math.floor(seconds%3600/60).toString().padStart(2,'0')}`;
}
function SpeedGauge({speed,status}:{speed:number|null;status:IconStatus}){
 const value=speed??0;
 const color=STATUS_COLORS[status].main,angle=Math.PI-(Math.min(Math.max(value,0),120)/120)*Math.PI;
 const ticks=Array.from({length:13},(_,i)=>{const a=Math.PI-i*Math.PI/12;return `<path d="M${50+36*Math.cos(a)} ${48-36*Math.sin(a)}L${50+43*Math.cos(a)} ${48-43*Math.sin(a)}" stroke="white" stroke-width="2"/>`}).join('');
 const xml=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 54"><path d="M8 48A42 42 0 0 1 92 48" fill="none" stroke="${color}" stroke-width="10"/>${ticks}<path d="M50 48L${50+27*Math.cos(angle)} ${48-27*Math.sin(angle)}" stroke="${color}" stroke-width="3" stroke-linecap="round"/><circle cx="50" cy="48" r="4" fill="#444"/></svg>`;
 return <View accessibilityLabel={`Current speed ${Math.round(value)} km/h`} style={styles.gauge}><SvgXml xml={xml} width="100%" height={51}/><Text style={styles.gaugeValue}>{Math.round(value)}<Text style={{fontSize:8}}> km/h</Text></Text></View>;
}
function Pair({left,right,a,b,color,icon,compact}:{left:string;right:string;a:string;b:string;color:string;icon:'map-marker-path'|'clock-fast'|'clock-alert'|'gauge';compact:boolean}){
 return <View style={[styles.pair,compact&&{minHeight:34,paddingVertical:3}]}><View style={styles.valueColumn}><Text maxFontSizeMultiplier={1.2} style={styles.label}>{left}</Text><Text maxFontSizeMultiplier={1.2} style={styles.value}>{a}</Text></View>{icon==='gauge'?<FontAwesome6 name="gauge" solid size={24} color={color}/>:<MaterialCommunityIcons name={icon} size={24} color={color}/>}<View style={[styles.valueColumn,{alignItems:'flex-end'}]}><Text maxFontSizeMultiplier={1.2} style={styles.label}>{right}</Text><Text maxFontSizeMultiplier={1.2} style={styles.value}>{b}</Text></View></View>;
}
export function LiveMapPanel({data,address,attribution,speed,status,compact,expanded,onExpandedChange,detailsMaxHeight,onPlayback,onShare,onNotification,relayAction,relayPending,onRelay,canShare=true,canNotify=true}:{data?:LiveMapData;address?:string|null;attribution?:string|null;speed:number|null;status:IconStatus;compact:boolean;expanded:boolean;onExpandedChange(expanded:boolean):void;detailsMaxHeight?:number;onPlayback():void;onShare():void;onNotification():void;relayAction?:'Lock'|'Unlock';relayPending?:boolean;onRelay?():void;canShare?:boolean;canNotify?:boolean}){
 const drag=useMemo(()=>PanResponder.create({
  onMoveShouldSetPanResponder:(_event,gesture)=>Math.abs(gesture.dy)>10&&Math.abs(gesture.dy)>Math.abs(gesture.dx)*1.2,
  onMoveShouldSetPanResponderCapture:(_event,gesture)=>Math.abs(gesture.dy)>10&&Math.abs(gesture.dy)>Math.abs(gesture.dx)*1.2,
  onPanResponderRelease:(_event,gesture)=>{
   if(gesture.dy<-24||gesture.dy<-8&&gesture.vy<-.35)onExpandedChange(true);
   else if(gesture.dy>24||gesture.dy>8&&gesture.vy>.35)onExpandedChange(false);
  },
  onPanResponderTerminationRequest:()=>true,
 }),[onExpandedChange]);
 const details=<>
 <Pair compact={compact} left="Today Km" right="From Last Stop" a={km(data?.todayKm)} b={km(data?.fromLastStopKm)} color="#9373bf" icon="map-marker-path"/>
 <Pair compact={compact} left="Today Running" right="From Last Stop" a={duration(data?.todayRunningSeconds)} b={duration(data?.fromLastStopSeconds)} color="#29c477" icon="clock-fast"/>
 <Pair compact={compact} left="Today Idle" right="Today Stop" a={duration(data?.todayIdleSeconds)} b={duration(data?.todayStoppedSeconds)} color="#f00000" icon="clock-alert"/>
 <Pair compact={compact} left="Avg Speed" right="Max Speed" a={speedLabel(data?.avgSpeed)} b={speedLabel(data?.maxSpeed)} color={STATUS_COLORS[status].main} icon="gauge"/>
 </>;
 const actions=<View style={styles.actions}><Pressable accessibilityRole="button" accessibilityLabel="Play Back" onPress={onPlayback} style={styles.action}><Feather name="play" size={21} color="#27b65e"/><Text style={styles.actionText}>Play Back</Text></Pressable>{relayAction&&<Pressable accessibilityRole="button" accessibilityLabel={relayPending?'Relay command pending':relayAction} onPress={onRelay} style={styles.action}><Feather name={relayPending?'clock':relayAction==='Unlock'?'unlock':'lock'} size={21} color="#12697a"/><Text style={styles.actionText}>{relayPending?'Pending':relayAction}</Text></Pressable>}<Pressable accessibilityRole="button" accessibilityLabel="Share live vehicle" disabled={!canShare} onPress={onShare} style={[styles.action,!canShare&&{opacity:.4}]}><ReportDots/><Text style={styles.actionText}>Share</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Notification" disabled={!canNotify} onPress={onNotification} style={[styles.action,!canNotify&&{opacity:.4}]}><MaterialCommunityIcons name="bell-badge-outline" size={23} color="#0f8a96"/><Text style={styles.actionText}>Notification</Text></Pressable></View>;
 return <View testID="live-map-panel" style={styles.panel}><View testID="live-map-panel-drag" {...drag.panHandlers}><Pressable accessibilityRole="button" accessibilityLabel={expanded?'Collapse live map details':'Expand live map details'} accessibilityHint="Swipe up to show all metrics, or swipe down to keep the map and summary visible." accessibilityState={{expanded}} onPress={()=>onExpandedChange(!expanded)}><View style={styles.handle}/><View style={styles.address}><MaterialCommunityIcons name="map-marker" size={23} color="#fa5a21"/><Text numberOfLines={2} maxFontSizeMultiplier={1.2} style={styles.addressText}>{address||'Address unavailable'}</Text></View>{attribution?<Text numberOfLines={1} style={styles.attribution}>{attribution}</Text>:null}
 <View style={styles.top}><SpeedGauge speed={speed} status={status}/><View style={styles.topCard}><MaterialCommunityIcons name="map-marker-distance" size={22} color="#9373bf"/><View><Text style={styles.label}>Today Km</Text><Text style={styles.value}>{km(data?.todayKm)}</Text></View></View><View style={styles.topCard}><MaterialCommunityIcons name="map-marker-path" size={22} color="#e879aa"/><View><Text style={styles.label}>Total Km</Text><Text style={styles.value}>{km(data?.totalKm)}</Text></View></View></View>
 </Pressable></View>{expanded?(detailsMaxHeight!==undefined?<ScrollView style={{maxHeight:detailsMaxHeight,flexGrow:0}} bounces={false}>{details}</ScrollView>:details):null}{actions}</View>;
}
const styles=StyleSheet.create({panel:{backgroundColor:'#eeeeeef2',paddingHorizontal:5,paddingTop:4,borderTopLeftRadius:14,borderTopRightRadius:14},handle:{width:34,height:3,borderRadius:2,backgroundColor:'#bbb',alignSelf:'center',marginBottom:4},address:{flexDirection:'row',alignItems:'center',minHeight:34,paddingBottom:4,gap:2},addressText:{fontSize:12,fontWeight:'600',flex:1,color:'#222',lineHeight:15},attribution:{fontSize:8,color:'#555'},top:{height:54,flexDirection:'row',gap:7,alignItems:'center',marginBottom:4},gauge:{flex:1,height:53,justifyContent:'flex-end'},gaugeValue:{position:'absolute',bottom:2,alignSelf:'center',fontSize:11,fontWeight:'700',color:'#111'},topCard:{flex:1,minHeight:44,borderRadius:7,backgroundColor:'#fff',flexDirection:'row',alignItems:'center',justifyContent:'center',gap:3,elevation:2,shadowOpacity:.15,shadowRadius:2,shadowOffset:{width:0,height:1}},pair:{minHeight:40,borderRadius:6,backgroundColor:'#fff',marginBottom:4,paddingHorizontal:7,paddingVertical:5,flexDirection:'row',alignItems:'center',elevation:2,shadowOpacity:.12,shadowRadius:2,shadowOffset:{width:0,height:1}},valueColumn:{flex:1,gap:1},label:{fontSize:11,fontWeight:'700',color:'#222'},value:{fontSize:11,color:'#333'},actions:{minHeight:54,backgroundColor:'#fff',flexDirection:'row',marginHorizontal:-5,borderTopWidth:1,borderColor:'#eee'},action:{flex:1,alignItems:'center',justifyContent:'center',gap:2},actionText:{fontSize:11,fontWeight:'500',color:'#111'}});
