// src/store/authStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import axios from '@/lib/axios';
import { signOutSupabase } from '@/lib/supabase';

interface User {
  _id: string;
  name: string;
  email: string;
  role: 'donor' | 'receiver' | 'hospital' | 'admin';
  bloodGroup?: string;
  profileImage?: string;
  isAvailable?: boolean;
  totalDonations?: number;
  rewardPoints?: number;
  badges?: Array<{ name: string; icon: string }>;
  phone?: string;
  age?: number;
  weight?: number;
  isVerified?: boolean;
  isActive?: boolean;
  redemptions?: Array<any>;
  hasChronicDisease?: boolean;
  notificationPreferences?: {
    emergency?: boolean;
    reminders?: boolean;
    updates?: boolean;
  };
}

interface AuthState {
  user: User | null;
  token: string | null;
  refreshToken: string | null;
  isLoading: boolean;
  error: string | null;

  login: (email: string, password: string) => Promise<void>;
  register: (data: Partial<User> & { password: string }) => Promise<void>;
  supabaseLogin: (accessToken: string, role?: string) => Promise<void>;
  setAuth: (user: User, token: string, refreshToken: string) => void;
  logout: () => void;
  updateUser: (updates: Partial<User>) => void;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      refreshToken: null,
      isLoading: false,
      error: null,

      login: async (email, password) => {
        set({ isLoading: true, error: null });
        try {
          const { data } = await axios.post('/auth/login', { email, password });
          set({
            user: data.user,
            token: data.accessToken,
            refreshToken: data.refreshToken,
            isLoading: false,
          });
        } catch (err: any) {
          set({ error: err.response?.data?.error || 'Login failed', isLoading: false });
          throw err;
        }
      },

      register: async (userData) => {
        set({ isLoading: true, error: null });
        try {
          const { data } = await axios.post('/auth/register', userData);
          set({
            user: data.user,
            token: data.accessToken,
            refreshToken: data.refreshToken,
            isLoading: false,
          });
        } catch (err: any) {
          const message = err.response?.data?.details?.join(', ') || err.response?.data?.error || 'Registration failed';
          set({ error: message, isLoading: false });
          throw err;
        }
      },

      supabaseLogin: async (accessToken, role) => {
        set({ isLoading: true, error: null });
        try {
          const { data } = await axios.post('/auth/supabase', { accessToken, role });
          set({
            user: data.user,
            token: data.accessToken,
            refreshToken: data.refreshToken,
            isLoading: false,
          });
        } catch (err: any) {
          set({ error: err.response?.data?.error || 'Supabase authentication failed', isLoading: false });
          throw err;
        }
      },

      setAuth: (user, token, refreshToken) => {
        set({ user, token, refreshToken, isLoading: false, error: null });
      },

      logout: () => {
        const { token } = get();
        if (token) {
          axios.post('/auth/logout').catch(() => {});
        }
        signOutSupabase();
        set({ user: null, token: null, refreshToken: null });
      },

      updateUser: (updates) => {
        set(state => ({ user: state.user ? { ...state.user, ...updates } : null }));
      },

      clearError: () => set({ error: null }),
    }),
    {
      name: 'lifelink-auth',
      partialize: (state) => ({
        user: state.user,
        token: state.token,
        refreshToken: state.refreshToken,
      }),
    }
  )
);
