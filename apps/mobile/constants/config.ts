// Expo substitutes only direct EXPO_PUBLIC accesses at bundle time.
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { resolveEndpoints, secureBuildEndpoints } from './endpoints';

// Demo mode is retired: the app always talks to the real backend. EXPO_PUBLIC_DEMO_MODE is ignored.
const demoMode: boolean = false;

const apiUrl = process.env.EXPO_PUBLIC_API_URL;
const socketUrl = process.env.EXPO_PUBLIC_SOCKET_URL;
const endpoints = resolveEndpoints({
  apiUrl,
  socketUrl,
  webHostname: Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.hostname : undefined,
  expoHostUri: Constants.expoConfig?.hostUri,
});

if (!demoMode && process.env.NODE_ENV === 'production' && !secureBuildEndpoints(apiUrl,socketUrl,Constants.expoConfig?.extra?.lanTest===true)) {
  throw new Error('Production requires HTTPS EXPO_PUBLIC_API_URL and EXPO_PUBLIC_SOCKET_URL');
}

export const config = {
  demoMode,
  showDemoNotice: process.env.EXPO_PUBLIC_SHOW_DEMO_NOTICE === 'true',
  ...endpoints,
};
