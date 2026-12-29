import { memo } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { Location, Vehicle } from '../../types/models';
import type { CardExtras } from '../../features/dashboard/model';
import { MetricIcon, type MetricIconKind } from './MetricIcon';
import { stateForVehicle, currentSpeedForVehicle, terminalIndicators } from '../../features/vehicles/status';
import { statusLabel } from '../../utils/format';
import { VehicleIcon } from './VehicleIcon';
import { addressCaption, addressLine, vehicleAddress } from '../../features/vehicles/addressLine';
function Metric({ label, value, icon }: { label: string; value?: string; icon: MetricIconKind }) {
  return <View style={styles.metric}><View style={styles.metricIcon}><MetricIcon kind={icon} /></View><View style={styles.metricText}><Text style={styles.metricLabel}>{label}</Text>{value ? <Text style={styles.metricValue}>{value}</Text> : null}</View></View>;
}
export const BikeCard = memo(function BikeCard({ vehicle, live, lastSaved, extra, onPress }: { vehicle: Vehicle; live?: Location; lastSaved?: Location | null; extra?: CardExtras; onPress(): void }) {
  const state=stateForVehicle(vehicle,live)??'UNKNOWN';
  const currentSpeed=currentSpeedForVehicle(vehicle,live);
  const indicators=terminalIndicators(vehicle,live);
  const address = vehicleAddress(lastSaved, live);
  const caption = addressCaption(address);
  return <Pressable accessibilityRole="button" accessibilityLabel={'Open actions for ' + vehicle.vehicle_number} onPress={onPress} style={styles.card}>
    <View style={styles.top}>
      <View style={styles.identity}><VehicleIcon type={vehicle.vehicle_type??extra?.visual} state={state} size={45}/><Text style={styles.number}>{vehicle.vehicle_number}</Text><Text numberOfLines={2} style={styles.alias}>({vehicle.alias ?? 'Vehicle'})</Text><Text style={styles.alias}>{statusLabel(state)}</Text>{vehicle.parking_enabled?<Text style={{fontSize:11,color:'#16834a',fontWeight:'600'}}>Parking ON</Text>:null}</View>
      <View style={styles.metrics}>
        <Metric label="KM" value={extra?.distance ?? '0.0 km'} icon="distance" />
        <Metric label="Fuel" value={extra?.fuel} icon="fuel" />
        <Metric label="Speed" value={currentSpeed == null ? '—' : String(Math.round(currentSpeed))} icon="speed" />
        <Metric label="Max Speed" value={extra?.maxSpeed ?? '0 km/h'} icon="maxSpeed" />
        <Metric label="Since" value={extra?.since ?? '—'} icon="since" />
        <Metric label="Last Sync" value={extra?.lastSync ?? (live ? new Date(live.server_received_at).toLocaleString() : '—')} icon="lastSync" />
      </View>
    </View>
    <View style={styles.indicators}>
      <MaterialCommunityIcons name="snowflake" size={21} color="#c5c8ca" />
      <MaterialCommunityIcons name="key" size={24} color={live?.ignition ? '#23ad12' : '#ff123b'} />
      <View style={styles.gps}><MaterialCommunityIcons name="crosshairs-gps" size={23} color="#151515" /><Text style={styles.gpsCount}>{live?.satellites ?? '—'}</Text></View>
      <MaterialCommunityIcons name="battery" size={28} style={{ transform: [{ rotate: '90deg' }] }} color={indicators.battery} />
      <MaterialCommunityIcons name={indicators.signal.name} size={24} color={indicators.signal.color} />
    </View>
    <View style={styles.address}><MaterialCommunityIcons name="sign-direction" size={25} color="#432568" /><View style={styles.addressBody}><Text style={styles.addressText}>{addressLine(address) ?? extra?.address ?? 'Address unavailable'}</Text>{caption ? <Text style={styles.addressCaption}>{caption}</Text> : null}</View></View>
    {address?.address_attribution ? <Text style={[styles.addressText,{paddingHorizontal:12,paddingBottom:8,fontSize:10}]}>{address.address_attribution.includes('OpenCellID')&&<><Text onPress={()=>void Linking.openURL('https://opencellid.org/').catch(()=>{})}>OpenCellID</Text> · <Text onPress={()=>void Linking.openURL('https://creativecommons.org/licenses/by-sa/4.0/').catch(()=>{})}>CC BY-SA 4.0</Text> · </>}<Text onPress={()=>void Linking.openURL('https://www.geoapify.com/').catch(()=>{})}>Geoapify</Text> · <Text onPress={()=>void Linking.openURL('https://www.openstreetmap.org/copyright').catch(()=>{})}>© OpenStreetMap contributors</Text></Text> : null}
  </Pressable>;
});
const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', marginHorizontal: 9, marginBottom: 10, borderRadius: 14, borderWidth: 1, borderColor: '#e7e7e7', elevation: 3, boxShadow: '0px 2px 4px #00000020', overflow: 'hidden' },
  top: { flexDirection: 'row', padding: 10, paddingBottom: 6, minHeight: 140, gap: 8 },
  identity: { width: '35%', alignItems: 'center', gap: 5 }, number: { fontSize: 16, fontWeight: '700', color: '#210c43', textAlign: 'center' }, alias: { fontSize: 12, color: '#28184b', textAlign: 'center', marginTop: 4, lineHeight: 16 },
  metrics: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start', gap: 4 },
  metric: { width: '48%', minHeight: 36, flexDirection: 'row', borderWidth: 1, borderColor: '#f0f0f2', borderRadius: 5, paddingHorizontal: 3, paddingVertical: 3, gap: 4, alignItems: 'flex-start' },
  metricIcon: { borderWidth: 1, borderColor: '#efeff1', borderRadius: 4, padding: 1 }, metricText: { flex: 1 }, metricLabel: { fontSize: 10, fontWeight: '600', color: '#210c43', marginBottom: 2 }, metricValue: { fontSize: 10, color: '#444', lineHeight: 12 },
  indicators: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, borderTopWidth: 1, borderTopColor: '#eee', height: 31 },
  gps: { alignItems: 'center', justifyContent: 'center' }, gpsCount: { position: 'absolute', fontSize: 8, backgroundColor: '#fff', color: '#222' },
  address: { flexDirection: 'row', paddingHorizontal: 11, paddingTop: 4, paddingBottom: 12, alignItems: 'flex-start', gap: 3 }, addressBody: { flex: 1 }, addressText: { fontSize: 12, lineHeight: 16, color: '#4d4d4d' }, addressCaption: { fontSize: 10, lineHeight: 13, color: '#8a8a8a', marginTop: 1 },
});
