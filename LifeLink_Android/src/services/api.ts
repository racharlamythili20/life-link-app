// src/services/api.ts
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  discoverWorkingServerBaseUrl,
  getSavedServerBaseUrl,
  getSyncServerBaseUrl,
  resolveBackendUrl,
} from '../utils/network';

const RAW_API_URL =
  process.env.EXPO_PUBLIC_API_URL ||
  'https://complications-gamecube-hundred-towns.trycloudflare.com/api';
const INITIAL_API_URL = resolveBackendUrl(RAW_API_URL);

const api = axios.create({
  baseURL: INITIAL_API_URL,
  timeout: 15000,
  headers: { 'Content-Type': 'application/json' },
});

export const getCurrentApiUrl = () => `${getSyncServerBaseUrl()}/api`;

api.interceptors.request.use(async (config) => {
  try {
    const base = await getSavedServerBaseUrl();
    config.baseURL = `${base}/api`;
    console.log('[API Request]', config.method?.toUpperCase(), 'URL:', (config.baseURL || '') + (config.url || ''));
    const stored = await AsyncStorage.getItem('lifelink-auth');
    if (stored) {
      const { state } = JSON.parse(stored);
      if (state?.token) config.headers.Authorization = `Bearer ${state.token}`;
    }
  } catch (e: any) {
    console.error('[API Request Prefetch Error]', e.message);
  }
  return config;
});

api.interceptors.response.use(
  (res) => {
    console.log('[API Response Success]', res.status, 'URL:', res.config.url);
    return res;
  },
  async (error) => {
    if (!error.config?.url?.endsWith('/auth/logout')) {
      console.warn('[API Response Error]', {
        status: error.response?.status,
        url: error.config?.url,
        baseURL: error.config?.baseURL,
        responseData: error.response?.data,
        message: error.message,
      });
    }

    // Auto-failover across candidate LAN/Hotspot and HTTPS tunnel URLs on network/timeout failure
    if (!error.response && error.config && !error.config._serverRetried) {
      error.config._serverRetried = true;
      try {
        const currentBase = String(error.config.baseURL || '').replace(/\/api\/?$/, '');
        const discovered = await discoverWorkingServerBaseUrl(true);
        if (discovered && discovered !== currentBase) {
          error.config.baseURL = `${discovered}/api`;
          return api(error.config);
        }
      } catch {}
    }

    if (error.response?.status === 401 && !error.config?._retry && !error.config?.url?.endsWith('/auth/logout')) {
      error.config._retry = true;
      try {
        const stored = await AsyncStorage.getItem('lifelink-auth');
        if (stored) {
          const { state } = JSON.parse(stored);
          if (state?.refreshToken) {
            const base = await getSavedServerBaseUrl();
            const { data } = await axios.post(
              `${base}/api/auth/refresh`,
              { refreshToken: state.refreshToken },
              { timeout: 15000 }
            );
            const updated = JSON.parse((await AsyncStorage.getItem('lifelink-auth')) || '{}');
            updated.state.token = data.accessToken;
            updated.state.refreshToken = data.refreshToken;
            await AsyncStorage.setItem('lifelink-auth', JSON.stringify(updated));
            error.config.headers.Authorization = `Bearer ${data.accessToken}`;
            return api(error.config);
          }
        }
      } catch (refreshErr: any) {
        console.error('[API Token Refresh Failed]', refreshErr.message);
        await AsyncStorage.removeItem('lifelink-auth');
      }
    }
    return Promise.reject(error);
  }
);

export default api;
