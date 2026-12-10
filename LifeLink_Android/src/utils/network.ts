// src/utils/network.ts
import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SERVER_URL_STORAGE_KEY = 'lifelink-server-url';

const DEFAULT_BASE_URL = (
  process.env.EXPO_PUBLIC_SOCKET_URL ||
  'https://principles-gaming-invalid-vacations.trycloudflare.com'
).replace(/\/+$/, '');

const RAW_FALLBACKS = (
  process.env.EXPO_PUBLIC_FALLBACK_URLS ||
  'http://10.23.68.70:5000,http://172.25.109.69:5000'
)
  .split(',')
  .map((u: string) => normalizeBaseUrl(u))
  .filter(Boolean);

let cachedOverrideUrl: string | null = null;
let cachedWorkingUrl: string | null = null;
let inFlightDiscovery: Promise<string> | null = null;
const urlChangeListeners = new Set<(url: string) => void>();

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/api\/?$/, '').replace(/\/+$/, '');
}

export function onServerUrlChanged(listener: (url: string) => void): () => void {
  urlChangeListeners.add(listener);
  return () => {
    urlChangeListeners.delete(listener);
  };
}

function notifyServerUrlChanged(url: string) {
  urlChangeListeners.forEach((fn) => {
    try {
      fn(url);
    } catch {}
  });
}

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

export function getCandidateServerUrls(savedUrl?: string | null): string[] {
  const candidates: string[] = [];
  const pushUnique = (raw?: string | null) => {
    if (!raw) return;
    const cleaned = resolveBackendUrl(normalizeBaseUrl(raw));
    if (cleaned && cleaned.startsWith('http') && !candidates.includes(cleaned)) {
      candidates.push(cleaned);
    }
  };

  pushUnique(savedUrl);
  pushUnique(cachedOverrideUrl);
  // Prefer direct LAN/Hotspot IP when on same Wi-Fi/Hotspot (sub-10ms latency)
  RAW_FALLBACKS.forEach(pushUnique);
  // Public Cloudflare HTTPS tunnel works across separate networks / mobile data
  pushUnique(DEFAULT_BASE_URL);
  if (Platform.OS === 'android') {
    pushUnique('http://10.0.2.2:5000');
  }
  return candidates;
}

export async function probeServerHealth(
  baseUrl: string,
  timeoutMs = 3500
): Promise<{ ok: boolean; url: string; latencyMs: number; error?: string }> {
  const cleaned = normalizeBaseUrl(baseUrl);
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${cleaned}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { ok: false, url: cleaned, latencyMs, error: `HTTP ${res.status}` };
    }
    const body = await res.json().catch(() => null);
    if (body && body.status === 'ok') {
      return { ok: true, url: cleaned, latencyMs };
    }
    return { ok: false, url: cleaned, latencyMs, error: 'Invalid /health response' };
  } catch (err: any) {
    return {
      ok: false,
      url: cleaned,
      latencyMs: Date.now() - start,
      error: err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Unreachable',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverWorkingServerBaseUrl(forceProbe = false): Promise<string> {
  if (!forceProbe && cachedWorkingUrl) {
    return cachedWorkingUrl;
  }
  if (!forceProbe && inFlightDiscovery) {
    return inFlightDiscovery;
  }

  const runDiscovery = async (): Promise<string> => {
    let saved: string | null = null;
    try {
      const raw = await AsyncStorage.getItem(SERVER_URL_STORAGE_KEY);
      if (raw && raw.trim()) {
        saved = normalizeBaseUrl(raw);
      }
    } catch {}

    const candidates = getCandidateServerUrls(saved);
    const results = await Promise.all(candidates.map((url) => probeServerHealth(url, 3500)));
    const healthy = results.filter((r) => r.ok);

    let chosen: string;
    if (healthy.length > 0) {
      // If user's saved URL is healthy, respect it; otherwise pick fastest responder
      const savedHealthy = saved ? healthy.find((r) => r.url === saved) : undefined;
      if (savedHealthy) {
        chosen = savedHealthy.url;
      } else {
        healthy.sort((a, b) => a.latencyMs - b.latencyMs);
        chosen = healthy[0].url;
        // Evict stale dead saved override so future cold boots don't stick to a dead LAN IP
        if (saved) {
          AsyncStorage.removeItem(SERVER_URL_STORAGE_KEY).catch(() => {});
        }
        cachedOverrideUrl = chosen;
      }
    } else {
      // None responded during probe; preserve manual saved or fall back to LAN/default
      chosen = saved || RAW_FALLBACKS[0] || resolveBackendUrl(DEFAULT_BASE_URL);
    }

    const prev = cachedWorkingUrl;
    cachedWorkingUrl = chosen;
    if (prev !== chosen) {
      notifyServerUrlChanged(chosen);
    }
    return chosen;
  };

  inFlightDiscovery = runDiscovery().finally(() => {
    inFlightDiscovery = null;
  });

  return inFlightDiscovery;
}

export async function getSavedServerBaseUrl(): Promise<string> {
  if (cachedWorkingUrl) return cachedWorkingUrl;
  if (cachedOverrideUrl) return cachedOverrideUrl;
  try {
    const saved = await AsyncStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (saved && saved.trim()) {
      const cleaned = normalizeBaseUrl(saved);
      cachedOverrideUrl = cleaned;
      return cleaned;
    }
  } catch {}
  return discoverWorkingServerBaseUrl(false);
}

export function getSyncServerBaseUrl(): string {
  return cachedWorkingUrl || cachedOverrideUrl || resolveBackendUrl(DEFAULT_BASE_URL);
}

export async function setSavedServerBaseUrl(url: string): Promise<string> {
  const cleaned = normalizeBaseUrl(url);
  cachedOverrideUrl = cleaned || null;
  cachedWorkingUrl = cleaned || null;
  if (cleaned) {
    await AsyncStorage.setItem(SERVER_URL_STORAGE_KEY, cleaned);
  } else {
    await AsyncStorage.removeItem(SERVER_URL_STORAGE_KEY);
  }
  const active = cleaned ? cleaned : await discoverWorkingServerBaseUrl(true);
  notifyServerUrlChanged(active);
  return active;
}
