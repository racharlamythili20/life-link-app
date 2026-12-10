// src/store/socketStore.ts
import { create } from 'zustand';
import { io, Socket } from 'socket.io-client';
import { Alert } from 'react-native';
import * as Notifications from 'expo-notifications';
import {
  discoverWorkingServerBaseUrl,
  getSavedServerBaseUrl,
  onServerUrlChanged,
} from '../utils/network';
import { useAuthStore } from './authStore';

interface SocketState {
  socket: Socket | null;
  isConnected: boolean;
  activeRequests: any[];
  donorLocations: Record<string, any>;
  connect: (token?: string) => Promise<void>;
  disconnect: () => void;
  updateLocation: (lat: number, lng: number) => void;
}

export const useSocketStore = create<SocketState>((set, get) => ({
  socket: null,
  isConnected: false,
  activeRequests: [],
  donorLocations: {},

  connect: async (token) => {
    const currentSocket = get().socket;
    const prevToken = (get() as any)._lastToken;
    const socketUrl = await getSavedServerBaseUrl();
    const prevUrl = (get() as any)._lastUrl;

    if (currentSocket?.connected && prevToken === token && prevUrl === socketUrl) {
      return;
    }

    if (currentSocket) {
      currentSocket.disconnect();
    }

    const socket = io(socketUrl, {
      auth: { token },
      reconnection: true,
      reconnectionDelay: 2000,
    });

    (set as any)({ _lastToken: token, _lastUrl: socketUrl });

    socket.on('connect', () => {
      set({ isConnected: true });
      if (token) {
        try {
          const payloadBase64 = token.split('.')[1];
          const decoded = JSON.parse(atob(payloadBase64));
          if (decoded.id) {
            socket.emit('join_room', `user:${decoded.id}`);
            if (decoded.role) socket.emit('join_room', `role:${decoded.role}`);
          }
        } catch {}
      }
    });

    socket.on('disconnect', () => set({ isConnected: false }));

    socket.on('connect_error', async () => {
      set({ isConnected: false });
      try {
        const nextUrl = await discoverWorkingServerBaseUrl(true);
        if (nextUrl && nextUrl !== (get() as any)._lastUrl) {
          get().connect(token);
        }
      } catch {}
    });

    if (!(get() as any)._unsubUrl) {
      const unsub = onServerUrlChanged((newUrl) => {
        if (newUrl && newUrl !== (get() as any)._lastUrl && get().socket) {
          get().connect((get() as any)._lastToken);
        }
      });
      (set as any)({ _unsubUrl: unsub });
    }

    // ─── Same-Account Real-Time Profile Sync ─────────────
    socket.on('user_profile_updated', (data) => {
      if (data?.user) {
        useAuthStore.getState().updateUser(data.user);
      }
    });

    socket.on('donor_reward_update', (data) => {
      if (data) {
        useAuthStore.getState().updateUser({
          ...(data.rewardPoints !== undefined ? { rewardPoints: data.rewardPoints } : {}),
          ...(data.totalDonations !== undefined ? { totalDonations: data.totalDonations } : {}),
          ...(data.badges !== undefined ? { badges: data.badges } : {}),
        });
      }
    });

    socket.on('points_updated', (data) => {
      if (data) {
        useAuthStore.getState().updateUser({
          ...(data.rewardPoints !== undefined ? { rewardPoints: data.rewardPoints } : {}),
          ...(data.redemptions !== undefined ? { redemptions: data.redemptions } : {}),
        });
      }
    });

    socket.on('donor_availability_update', ({ donorId, isAvailable }) => {
      const cur = useAuthStore.getState().user;
      if (cur && cur._id === donorId?.toString()) {
        useAuthStore.getState().updateUser({ isAvailable });
      }
    });

    const handleNewReq = async (data: any) => {
      const request = data?.request || data;
      if (!request?._id) return;
      set(state => ({
        activeRequests: [request, ...state.activeRequests.filter(r => r._id !== request._id).slice(0, 49)]
      }));

      try {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: `🚨 ${request.isEmergency ? 'Emergency' : 'New'}: ${request.bloodGroup} Needed`,
            body: `${request.unitsRequired || 1} unit(s) at ${request.hospitalName || 'nearby hospital'}`,
            data: { requestId: request._id, type: 'emergency' },
            sound: true,
            priority: Notifications.AndroidNotificationPriority.MAX,
          },
          trigger: null,
        });
      } catch {}
    };

    socket.on('new_request', handleNewReq);
    socket.on('new_emergency_request', handleNewReq);

    socket.on('request_feed_update', (data) => {
      if (data.type === 'new' && data.request) {
        handleNewReq(data.request);
      } else if (data.type === 'cancelled' || data.type === 'fulfilled') {
        set(state => ({
          activeRequests: state.activeRequests.filter(r => r._id !== data.requestId),
        }));
      }
    });

    socket.on('request_cancelled', ({ requestId }) => {
      set(state => ({
        activeRequests: state.activeRequests.filter(r => r._id !== requestId),
      }));
    });

    socket.on('donor_location_update', (data) => {
      set(state => ({
        donorLocations: { ...state.donorLocations, [data.donorId]: data },
      }));
    });

    socket.on('request_accepted', () => {
      Alert.alert('✅ Donor Found', 'A donor has accepted your blood request!');
    });

    set({ socket });
  },

  disconnect: () => {
    get().socket?.disconnect();
    set({ socket: null, isConnected: false });
  },

  updateLocation: (lat, lng) => {
    get().socket?.emit('update_location', { lat, lng });
  },
}));
