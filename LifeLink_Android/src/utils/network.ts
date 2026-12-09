// src/utils/network.ts
import { NativeModules, Platform } from 'react-native';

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
