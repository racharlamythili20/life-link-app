// src/utils/network.ts
import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SERVER_URL_STORAGE_KEY = 'lifelink-server-url';

const DEFAULT_BASE_URL = (process.env.EXPO_PUBLIC_SOCKET_URL || 'https://principles-gaming-invalid-vacations.trycloudflare.com').replace(/\/+$/, '');

let cachedOverrideUrl: string | null = null;

/**
 * Resolves localhost URLs on Android emulators (10.0.2.2) and physical devices
 * running via Expo Go (by extracting the Metro bundler host IP).
 */
export function resolveBackendUrl(rawUrl: string): string {
  if (!rawUrl.includes('localhost') && !rawUrl.includes('127.0.0.1')) {
    return rawUrl;
  }

  if (Platform.OS === 'web') {
    return rawUrl;
  }

  try {
    const scriptURL: string | undefined = NativeModules?.SourceCode?.scriptURL;
    if (scriptURL) {
      const match = scriptURL.match(/^https?:\/\/([^:/]+)/);
      const host = match?.[1];
      if (host && host !== 'localhost' && host !== '127.0.0.1') {
        return rawUrl.replace(/localhost|127\.0\.0\.1/g, host);
      }
    }
  } catch {}

  if (Platform.OS === 'android') {
    return rawUrl.replace(/localhost|127\.0\.0\.1/g, '10.0.2.2');
  }

  return rawUrl;
}

export async function getSavedServerBaseUrl(): Promise<string> {
  if (cachedOverrideUrl) return cachedOverrideUrl;
  try {
    const saved = await AsyncStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (saved && saved.trim()) {
      cachedOverrideUrl = saved.trim().replace(/\/+$/, '');
      return cachedOverrideUrl;
    }
  } catch {}
  return resolveBackendUrl(DEFAULT_BASE_URL);
}

export function getSyncServerBaseUrl(): string {
  return cachedOverrideUrl || resolveBackendUrl(DEFAULT_BASE_URL);
}

export async function setSavedServerBaseUrl(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/api\/?$/, '').replace(/\/+$/, '');
  cachedOverrideUrl = cleaned || null;
  if (cleaned) {
    await AsyncStorage.setItem(SERVER_URL_STORAGE_KEY, cleaned);
  } else {
    await AsyncStorage.removeItem(SERVER_URL_STORAGE_KEY);
  }
  return getSyncServerBaseUrl();
}
