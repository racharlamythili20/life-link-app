// src/app/dashboard/map/page.tsx
'use client';
import { useEffect, useRef, useState } from 'react';
import {
  MapPin,
  Users,
  Droplets,
  Navigation,
  Filter,
  Crosshair,
  Search,
  MousePointerClick,
} from 'lucide-react';
import api from '@/lib/axios';
import { useSocketStore } from '@/store/socketStore';
import { useAuthStore } from '@/store/authStore';
import toast from 'react-hot-toast';
import { LiveMapView } from '@/components/LiveMapView';
import {
  ExactCoords,
  extractProfileLocation,
  getExactBrowserPosition,
  reverseGeocodeCoords,
  searchPlacesNominatim,
  watchExactBrowserPosition,
} from '@/lib/location';

const BLOOD_GROUPS = ['All', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export default function MapPage() {
  const { user, updateUser } = useAuthStore();
  const { donorLocations, updateLocation, socket } = useSocketStore();
  const [donors, setDonors] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [userLocation, setUserLocation] = useState<ExactCoords | null>(() =>
    extractProfileLocation(user)
  );
  const [selectedBloodGroup, setSelectedBloodGroup] = useState('All');
  const [radius, setRadius] = useState(25);
  const [locating, setLocating] = useState(true);
  const [pinMode, setPinMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ lat: number; lng: number; address: string }>
  >([]);
  const [searching, setSearching] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const lastSavedRef = useRef<{ lat: number; lng: number } | null>(null);

  const persistUserCoords = async (coords: ExactCoords) => {
    updateLocation(coords.lat, coords.lng);
    const prev = lastSavedRef.current;
    const movedEnough =
      !prev ||
      Math.abs(prev.lat - coords.lat) > 0.0002 ||
      Math.abs(prev.lng - coords.lng) > 0.0002;
    if (!movedEnough) return;
    lastSavedRef.current = { lat: coords.lat, lng: coords.lng };
    if (user) {
      updateUser({
        location: {
          type: 'Point',
          coordinates: [coords.lng, coords.lat],
          address: coords.address || (user as any)?.location?.address || '',
        },
      } as any);
      api
        .put('/donors/location', {
          lat: coords.lat,
          lng: coords.lng,
          address: coords.address || '',
        })
        .catch(() => {});
    }
  };

  const applyExactLocation = async (
    next: ExactCoords,
    panZoom?: number
  ) => {
    const address =
      next.address || (await reverseGeocodeCoords(next.lat, next.lng));
    const full: ExactCoords = { ...next, address };
    setUserLocation(full);
    if (panZoom) {
      setFocusPoint((p) => ({
        lat: full.lat,
        lng: full.lng,
        zoom: panZoom,
        seq: (p?.seq || 0) + 1,
      }));
    }
    persistUserCoords(full);
    fetchNearby(full.lat, full.lng);
  };

  const fetchNearby = async (lat: number, lng: number) => {
    try {
      const bg = selectedBloodGroup !== 'All' ? `&bloodGroup=${encodeURIComponent(selectedBloodGroup)}` : '';
      const [donorRes, nearReqRes, activeReqRes] = await Promise.all([
        api.get(`/donors/nearby?lat=${lat}&lng=${lng}&radius=${radius}${bg}&limit=50`).catch(() => ({ data: { donors: [] } })),
        api.get(`/requests?lat=${lat}&lng=${lng}&radius=${radius}&status=active${bg}&limit=30`).catch(() => ({ data: { requests: [] } })),
        api.get(`/requests?status=active${bg}&limit=30`).catch(() => ({ data: { requests: [] } })),
      ]);

      setDonors(donorRes.data?.donors || []);

      const reqMap = new Map<string, any>();
      [...(nearReqRes.data?.requests || []), ...(activeReqRes.data?.requests || [])].forEach(
        (r: any) => {
          if (r?._id) reqMap.set(r._id, r);
        }
      );
      setRequests(Array.from(reqMap.values()));
    } catch {
      toast.error('Failed to load map data');
    }
  };

  const detectExactLocation = async (zoomOnLock = 16) => {
    setLocating(true);
    try {
      const exact = await getExactBrowserPosition(10000);
      await applyExactLocation(exact, zoomOnLock);
    } catch {
      const profileLoc = extractProfileLocation(user);
      if (profileLoc) {
        await applyExactLocation(profileLoc, 14);
      } else {
        const fallback: ExactCoords = {
          lat: 13.0827,
          lng: 80.2707,
          address: 'Location permission denied — search or click map to pin exact location',
          source: 'fallback',
        };
        setUserLocation((prev) => prev || fallback);
        fetchNearby(fallback.lat, fallback.lng);
      }
    } finally {
      setLocating(false);
    }
  };

  useEffect(() => {
    detectExactLocation(16);

    const stopWatch = watchExactBrowserPosition(async (coords) => {
      const address = await reverseGeocodeCoords(coords.lat, coords.lng);
      const updated: ExactCoords = { ...coords, address };
      setUserLocation(updated);
      persistUserCoords(updated);
    });

    return () => stopWatch();
  }, []);

  useEffect(() => {
    if (userLocation) {
      fetchNearby(userLocation.lat, userLocation.lng);
    }
  }, [selectedBloodGroup, radius]);

  useEffect(() => {
    if (!socket || !userLocation) return;
    const refresh = () => fetchNearby(userLocation.lat, userLocation.lng);
    socket.on('new_request', refresh);
    socket.on('new_emergency_request', refresh);
    socket.on('request_feed_update', refresh);
    socket.on('request_cancelled', refresh);
    return () => {
      socket.off('new_request', refresh);
      socket.off('new_emergency_request', refresh);
      socket.off('request_feed_update', refresh);
      socket.off('request_cancelled', refresh);
    };
  }, [socket, userLocation, selectedBloodGroup, radius]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const hits = await searchPlacesNominatim(searchQuery, 5);
      setSearchResults(hits);
      if (hits.length === 0) {
        toast.error('No matching location found');
      } else {
        await applyExactLocation({ ...hits[0], source: 'search' }, 16);
        toast.success('Map centered on exact location');
      }
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-black text-white">
            <span className="text-gradient">LIVE</span> MAP
          </h1>
          <p className="text-slate-400 mt-1">
            Exact GPS & real-time donor / emergency request locations
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => detectExactLocation(16)}
            disabled={locating}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-500/15 border border-blue-500/40 text-blue-300 text-sm font-semibold hover:bg-blue-500/25 transition-all disabled:opacity-60"
          >
            <Crosshair size={16} className={locating ? 'animate-spin' : ''} />
            {locating ? 'Locating GPS...' : 'My Exact Location'}
          </button>
          <button
            type="button"
            onClick={() => {
              setPinMode((p) => !p);
              toast(!pinMode ? 'Click anywhere on the map to set your exact pin' : 'Pin mode off');
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-semibold transition-all ${
              pinMode
                ? 'bg-red-500/20 border-red-500 text-red-300'
                : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
            }`}
          >
            <MousePointerClick size={16} />
            {pinMode ? 'Click Map to Pin (ON)' : 'Set Pin on Map'}
          </button>
          <div className="live-badge">
            <span className="live-dot" />
            Live tracking
          </div>
        </div>
      </div>

      {/* Exact Location Search & Live Coordinates Bar */}
      <div className="glass-card p-4 space-y-3">
        <form onSubmit={handleSearch} className="flex gap-2 flex-wrap">
          <div className="flex-1 min-w-[220px] relative">
            <Search size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search exact street, hospital, area or city..."
              className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-red-500/50"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-all disabled:opacity-50"
          >
            {searching ? 'Searching...' : 'Find Exact Place'}
          </button>
        </form>

        {searchResults.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {searchResults.map((res, idx) => (
              <button
                key={`${res.lat}-${res.lng}-${idx}`}
                type="button"
                onClick={() => {
                  applyExactLocation({ ...res, source: 'search' }, 16);
                  setSearchResults([]);
                }}
                className="text-xs px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-slate-300 hover:border-red-500/40 truncate max-w-xs"
              >
                📍 {res.address}
              </button>
            ))}
          </div>
        )}

        {userLocation && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-200">
            <span className="truncate max-w-2xl">
              📍 <strong>{userLocation.address || 'Pinned location'}</strong>
            </span>
            <span className="font-mono text-blue-300">
              {userLocation.lat.toFixed(6)}, {userLocation.lng.toFixed(6)}
              {userLocation.accuracy ? ` (±${userLocation.accuracy}m)` : ''}
            </span>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="glass-card p-4 flex flex-wrap gap-4 items-center">
        <div className="flex items-center gap-2">
          <Filter size={16} className="text-slate-400" />
          <span className="text-slate-400 text-sm font-medium">Blood Group:</span>
        </div>
        <div className="flex gap-2 flex-wrap">
          {BLOOD_GROUPS.map((bg) => (
            <button
              key={bg}
              onClick={() => setSelectedBloodGroup(bg)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                selectedBloodGroup === bg
                  ? 'border-red-500 bg-red-500/20 text-red-400'
                  : 'border-white/10 text-slate-400 hover:border-white/30'
              }`}
            >
              {bg}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-slate-400 text-sm">Radius: {radius}km</span>
          <input
            type="range"
            min="5"
            max="50"
            step="5"
            value={radius}
            onChange={(e) => setRadius(parseInt(e.target.value, 10))}
            className="w-24 accent-red-500"
          />
        </div>
      </div>

      {/* Stats bar */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { icon: Users, label: 'Donors Nearby', value: donors.length, color: 'text-red-400' },
          { icon: MapPin, label: 'Active Requests', value: requests.length, color: 'text-orange-400' },
          { icon: Navigation, label: 'Live Tracking', value: Object.keys(donorLocations).length, color: 'text-green-400' },
        ].map((s) => (
          <div key={s.label} className="glass-card p-4 flex items-center gap-3">
            <s.icon size={20} className={s.color} />
            <div>
              <div className="font-display text-2xl font-black text-white">{s.value}</div>
              <div className="text-slate-500 text-xs">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Map + Sidebar */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 glass-card overflow-hidden" style={{ height: '520px' }}>
          <LiveMapView
            donors={donors}
            requests={requests}
            userLocation={userLocation}
            donorLocations={donorLocations}
            radiusKm={radius}
            height="520px"
            interactivePinMode={pinMode}
            focusPoint={focusPoint}
            onMapClick={async ({ lat, lng }) => {
              setPinMode(false);
              await applyExactLocation({ lat, lng, source: 'manual' }, 16);
              toast.success('Exact location updated from map pin');
            }}
          />
        </div>

        {/* Sidebar list */}
        <div className="space-y-4">
          <div className="glass-card p-4">
            <h3 className="font-semibold text-white mb-3 flex items-center gap-2">
              <Droplets size={16} className="text-red-400" /> Nearby Donors ({donors.length})
            </h3>
            <div className="space-y-2 max-h-56 overflow-y-auto no-scrollbar">
              {donors.length === 0 ? (
                <p className="text-slate-500 text-sm">No donors found in this area</p>
              ) : (
                donors.map((donor) => (
                  <button
                    key={donor._id}
                    type="button"
                    onClick={() => {
                      const c = donor.location?.coordinates;
                      if (Array.isArray(c) && (c[0] !== 0 || c[1] !== 0)) {
                        setFocusPoint((p) => ({
                          lat: c[1],
                          lng: c[0],
                          zoom: 16,
                          seq: (p?.seq || 0) + 1,
                        }));
                      }
                    }}
                    className="w-full text-left flex items-center gap-3 p-2.5 rounded-xl bg-white/5 hover:bg-white/10 transition-all"
                  >
                    <div className="blood-badge text-xs w-10 h-10">{donor.bloodGroup}</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-medium truncate">{donor.name}</p>
                      <p className="text-slate-500 text-xs">{donor.totalDonations || 0} donations</p>
                    </div>
                    <div className={`w-2 h-2 rounded-full ${donor.isAvailable ? 'bg-green-400' : 'bg-slate-600'}`} />
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="glass-card p-4">
            <h3 className="font-semibold text-white mb-3 flex items-center gap-2">
              <MapPin size={16} className="text-orange-400" /> Active Requests ({requests.length})
            </h3>
            <div className="space-y-2 max-h-56 overflow-y-auto no-scrollbar">
              {requests.length === 0 ? (
                <p className="text-slate-500 text-sm">No active requests nearby</p>
              ) : (
                requests.map((req) => (
                  <button
                    key={req._id}
                    type="button"
                    onClick={() => {
                      const c = req.location?.coordinates;
                      if (Array.isArray(c) && (c[0] !== 0 || c[1] !== 0)) {
                        setFocusPoint((p) => ({
                          lat: c[1],
                          lng: c[0],
                          zoom: 16,
                          seq: (p?.seq || 0) + 1,
                        }));
                      }
                    }}
                    className="w-full text-left flex items-center gap-3 p-2.5 rounded-xl bg-white/5 hover:bg-white/10 transition-all"
                  >
                    <div className="blood-badge text-xs w-10 h-10">{req.bloodGroup}</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-medium truncate">{req.hospitalName}</p>
                      <p className="text-slate-500 text-xs">{req.unitsRequired} units needed</p>
                    </div>
                    <span className={`priority-${req.priority} text-xs`}>{req.priority}</span>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Legend */}
          <div className="glass-card p-4">
            <h3 className="font-semibold text-white mb-3">Map Legend</h3>
            <div className="space-y-2 text-sm">
              {[
                { color: '#3b82f6', label: 'Your Exact Location' },
                { color: '#ef4444', label: 'Donors (by blood group)' },
                { color: '#22c55e', label: 'Live tracking donors' },
                { color: '#f97316', label: 'Active blood requests' },
              ].map((l) => (
                <div key={l.label} className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full" style={{ background: l.color }} />
                  <span className="text-slate-400">{l.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
