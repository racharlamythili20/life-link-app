// src/store/socketStore.tsx
import { create } from 'zustand';
import { io, Socket } from 'socket.io-client';
import toast from 'react-hot-toast';
import { useAuthStore } from './authStore';

interface SocketState {
  socket: Socket | null;
  isConnected: boolean;
  activeRequests: any[];
  donorLocations: Record<string, { coordinates: [number, number]; name: string; bloodGroup: string }>;

  connect: (token?: string) => void;
  disconnect: () => void;
  updateLocation: (lat: number, lng: number) => void;
  joinRequest: (requestId: string) => void;
  joinChat: (chatId: string) => void;
  sendMessage: (chatId: string, content: string) => void;
}

export const useSocketStore = create<SocketState>((set, get) => ({
  socket: null,
  isConnected: false,
  activeRequests: [],
  donorLocations: {},

  connect: (token) => {
    const existing = get().socket;
    if (existing) {
      existing.disconnect();
    }

    const url = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:5000';

    const socket = io(url, {
      auth: { token },
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 10,
    });

    socket.on('connect', () => {
      set({ isConnected: true });
    });

    socket.on('reconnect', () => {
      set({ isConnected: true });
    });

    socket.on('disconnect', () => {
      set({ isConnected: false });
    });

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

    // ─── Emergency Requests ──────────────────────────────
    socket.on('new_emergency_request', (data) => {
      const request = data?.request || data;
      if (!request?._id) return;
      toast.custom(() => (
        <div className="glass-card p-4 max-w-sm border-red-500">
          <div className="flex items-center gap-3">
            <span className="text-2xl">🚨</span>
            <div>
              <p className="font-bold text-red-400">Emergency Blood Request!</p>
              <p className="text-sm text-slate-300">
                {request.bloodGroup} needed at {request.hospitalName}
              </p>
            </div>
          </div>
        </div>
      ), { duration: 8000 });

      set(state => ({
        activeRequests: [request, ...state.activeRequests.filter(r => r._id !== request._id).slice(0, 49)],
      }));
    });

    socket.on('new_request', (data) => {
      const request = data?.request || data;
      if (!request?._id) return;
      set(state => ({
        activeRequests: [request, ...state.activeRequests.filter(r => r._id !== request._id).slice(0, 49)],
      }));
    });

    socket.on('request_feed_update', (data) => {
      if (data.type === 'new' && data.request?._id) {
        set(state => ({
          activeRequests: [data.request, ...state.activeRequests.filter(r => r._id !== data.request._id).slice(0, 49)],
        }));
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

    // ─── Donor Locations ─────────────────────────────────
    socket.on('donor_location_update', (data) => {
      set(state => ({
        donorLocations: {
          ...state.donorLocations,
          [data.donorId]: {
            coordinates: data.coordinates,
            name: data.name,
            bloodGroup: data.bloodGroup,
          },
        },
      }));
    });

    socket.on('donor_availability_update', ({ donorId, isAvailable }) => {
      const currentUser = useAuthStore.getState().user;
      if (currentUser && currentUser._id === donorId?.toString()) {
        useAuthStore.getState().updateUser({ isAvailable });
      }
    });

    // ─── Request Accepted ────────────────────────────────
    socket.on('request_accepted', () => {
      toast.success('A donor has accepted your blood request!');
    });

    set({ socket });
  },

  disconnect: () => {
    const { socket } = get();
    if (socket) {
      socket.disconnect();
      set({ socket: null, isConnected: false });
    }
  },

  updateLocation: (lat, lng) => {
    get().socket?.emit('update_location', { lat, lng });
  },

  joinRequest: (requestId) => {
    get().socket?.emit('join_request', requestId);
  },

  joinChat: (chatId) => {
    get().socket?.emit('join_chat', chatId);
  },

  sendMessage: (chatId, content) => {
    get().socket?.emit('send_message', { chatId, content });
  },
}));
