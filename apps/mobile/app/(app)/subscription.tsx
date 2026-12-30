import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { demoSubscriptions } from '../../features/demo/data';
import type { SubscriptionRecord } from '../../features/profile/types';
import { useQuery } from '@tanstack/react-query';
import { config } from '../../constants/config';
import { getSubscriptions } from '../../services/api/subscriptions';
import { Loading, ErrorState } from '../../components/StateViews';

function billingDate(date: string | null) {
  return date ? date.split('-').reverse().join('-') : 'Not set';
}

export default function SubscriptionScreen() {
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState('');
  const query = useQuery({ queryKey: ['vehicle-subscriptions'], queryFn: ({ signal }) => getSubscriptions(signal), enabled: !config.demoMode, retry: 1 });
  const subscriptions: SubscriptionRecord[] = config.demoMode ? demoSubscriptions : (query.data ?? []).map((item, index) => ({
    id: item.id, badgeIndex: index + 1, vehicle_number: item.vehicle_number,
    subscriptionStart: billingDate(item.billing_start), subscriptionDue: billingDate(item.billing_due),
  }));
  const visible = subscriptions.filter(item => item.vehicle_number.toLowerCase().includes(search.trim().toLowerCase()));

  const renderItem = ({ item }: { item: SubscriptionRecord }) => (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{item.badgeIndex}</Text>
        </View>
        <Text style={styles.vehicleNumber}>{item.vehicle_number}</Text>
      </View>
      <View style={styles.divider} />
      <View style={styles.cardBody}>
        <View style={styles.dateCol}>
          <Text style={styles.startLabel}>Subscription Start</Text>
          <Text style={styles.dateValue}>{item.subscriptionStart}</Text>
        </View>
        <View style={[styles.dateCol, styles.rightCol]}>
          <Text style={styles.dueLabel}>Subscription Due</Text>
          <Text style={[styles.dateValue, styles.rightText]}>{item.subscriptionDue}</Text>
        </View>
      </View>
    </View>
  );

  return (
    <View style={styles.page}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.canGoBack() ? router.back() : router.replace('/(app)')}
          hitSlop={10}
          style={styles.backButton}
        >
          <Feather name="arrow-left" size={24} color="#111" />
        </Pressable>
        <Text style={styles.headerTitle}>Subscription</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Filter by vehicle" accessibilityState={{expanded:filterOpen}}
          hitSlop={10} style={styles.filterButton} onPress={() => {setFilterOpen(!filterOpen);if(filterOpen)setSearch('');}}>
          <Feather name="filter" size={22} color={filterOpen ? '#b91c1c' : '#172b3d'} />
        </Pressable>
      </View>
      {filterOpen && <TextInput accessibilityLabel="Vehicle number" placeholder="Search vehicle number" autoCapitalize="characters"
        value={search} onChangeText={setSearch} style={styles.search} />}

      {!config.demoMode && query.isLoading ? <Loading message="Loading subscriptions…" /> : !config.demoMode && query.isError && !query.data ? <ErrorState message="Subscriptions unavailable" retry={() => query.refetch()} /> : <FlatList
        data={visible}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        refreshing={!config.demoMode && query.isRefetching}
        onRefresh={config.demoMode ? undefined : () => { void query.refetch(); }}
        ListEmptyComponent={<Text style={styles.empty}>{search.trim() ? 'No vehicles match your search.' : 'No vehicles on this account.'}</Text>}
      />}
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  header: {
    height: 52,
    backgroundColor: '#fff',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  backButton: {
    padding: 4,
    marginRight: 16,
  },
  headerTitle: {
    flex: 1,
    fontSize: 20,
    fontWeight: '700',
    color: '#111827',
  },
  filterButton: {padding: 8},
  search: {backgroundColor: '#fff', marginHorizontal: 14, marginTop: 12, padding: 12, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, color: '#0f172a'},
  empty: {color: '#475569', padding: 12},
  list: {
    padding: 14,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 14,
    overflow: 'hidden',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  badge: {
    backgroundColor: '#ef4444',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 40,
  },
  badgeText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '800',
  },
  vehicleNumber: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0f172a',
    letterSpacing: 0.5,
  },
  divider: {
    height: 1,
    backgroundColor: '#f1f5f9',
  },
  cardBody: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  dateCol: {
    flex: 1,
  },
  rightCol: {
    alignItems: 'flex-end',
  },
  startLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#10b981',
    marginBottom: 4,
  },
  dueLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#ef4444',
    marginBottom: 4,
    textAlign: 'right',
  },
  dateValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1e293b',
  },
  rightText: {
    textAlign: 'right',
  },
});
