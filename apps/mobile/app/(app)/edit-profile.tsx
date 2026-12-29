import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Screen, form } from '../../components/MobileForm';
import { ErrorState, Loading } from '../../components/StateViews';
import { config } from '../../constants/config';
import type { MobileAccount } from '../../features/account/capabilities';
import { mobileAccountKey, mobileMessage, saveOwnProfile, useAccount, type ProfileFields } from '../../services/api/mobile';
import { useAuthStore } from '../../store/authStore';

export default function EditProfile() {
  const account = useAccount();
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  if (config.demoMode) return <Redirect href="/(app)/profile" />;
  if (!focused) return null;
  if (account.isLoading) return <Loading />;
  if (!account.data) return <Screen backTo="profile" title="Edit Profile"><ErrorState message="Unable to load your profile." retry={() => account.refetch()} /></Screen>;
  return <ProfileForm key={account.data.id} account={account.data} />;
}

function ProfileForm({ account }: { account: MobileAccount }) {
  const cache = useQueryClient();
  const [draft, setDraft] = useState<ProfileFields>({
    name: account.name ?? '', email: account.email, mobile: account.mobile ?? '', address: account.address ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const edit = (field: keyof ProfileFields, value: string) => setDraft(current => ({ ...current, [field]: value }));
  const back = () => { if (!saving.current) router.replace('/(app)/profile'); };

  async function save() {
    if (saving.current) return;
    const session = useAuthStore.getState().sessionKey;
    if (!session) return;
    const values = { name: draft.name.trim(), email: draft.email.trim(), mobile: draft.mobile.trim(), address: draft.address.trim() };
    if (!values.name || !values.email) { setError('Enter your name and email address.'); return; }
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const updated = await saveOwnProfile(values);
      const key = mobileAccountKey(session);
      await cache.cancelQueries({ queryKey: key, exact: true });
      if (useAuthStore.getState().sessionKey !== session) return;
      cache.setQueryData<MobileAccount>(key, current => current ? { ...current, ...updated } : current);
      if (mounted.current) router.replace('/(app)/profile');
    } catch (cause) {
      if (mounted.current) setError(mobileMessage(cause));
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <Screen title="Edit Profile" onBack={back}>
    <View style={form.card}>
      <Field label="Name" value={draft.name} onChangeText={value => edit('name', value)} autoCapitalize="words" autoComplete="name" maxLength={120} editable={!busy} />
      <Field label="Email" value={draft.email} onChangeText={value => edit('email', value)} keyboardType="email-address" autoComplete="email" maxLength={254} editable={!busy} />
      <Field label="Mobile" value={draft.mobile} onChangeText={value => edit('mobile', value)} keyboardType="phone-pad" autoComplete="tel" maxLength={21} editable={!busy} />
      <Field label="Address" value={draft.address} onChangeText={value => edit('address', value)} autoCapitalize="sentences" multiline maxLength={500} editable={!busy} />
      {error ? <Text accessibilityRole="alert" style={form.error}>{error}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={back} style={[form.button, { flex: 1, backgroundColor: '#657080' }]}><Text style={form.buttonText}>Back</Text></Pressable>
        <View style={{ flex: 1 }}><Button label={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={() => void save()} /></View>
      </View>
    </View>
  </Screen>;
}
