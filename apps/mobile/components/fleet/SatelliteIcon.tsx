import { StyleSheet, Text, View } from 'react-native';

const SIZE = 23;
const INK = '#151515';

// Crosshair ring with four ticks and only the count in the centre.
export function SatelliteIcon({ count }: { count?: number | null }) {
  const label = count == null || !Number.isFinite(count) ? '\u2014' : String(Math.max(0, Math.round(count)));
  const fontSize = label.length <= 1 ? 10 : label.length === 2 ? 8.5 : 7;
  return <View testID="satellite-icon" accessible accessibilityLabel={`Satellites ${label}`} style={styles.box}>
    <View style={styles.ring} />
    <View style={[styles.tickV, { top: 0 }]} /><View style={[styles.tickV, { bottom: 0 }]} />
    <View style={[styles.tickH, { left: 0 }]} /><View style={[styles.tickH, { right: 0 }]} />
    <Text allowFontScaling={false} numberOfLines={1} style={[styles.count, { fontSize }]}>{label}</Text>
  </View>;
}

const styles = StyleSheet.create({
  box: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', left: 3.5, top: 3.5, width: 16, height: 16, borderRadius: 8, borderWidth: 1.8, borderColor: INK },
  tickV: { position: 'absolute', left: 10.6, width: 1.8, height: 5, backgroundColor: INK },
  tickH: { position: 'absolute', top: 10.6, height: 1.8, width: 5, backgroundColor: INK },
  count: { color: INK, fontWeight: '800', textAlign: 'center', includeFontPadding: false, width: SIZE, lineHeight: 12 },
});