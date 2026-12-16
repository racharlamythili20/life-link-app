// src/components/LiveMapView.tsx
'use client';
import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type { ExactCoords } from '@/lib/location';

interface LiveMapViewProps {
  donors?: any[];
  requests?: any[];
  userLocation: ExactCoords | null;
  donorLocations?: Record<string, any>;
  radiusKm?: number;
  height?: string;
  interactivePinMode?: boolean;
  focusPoint?: { lat: number; lng: number; zoom?: number; seq: number } | null;
  onMapClick?: (coords: { lat: number; lng: number }) => void;
}

const TILE_LAYERS = {
  street: {
    name: 'Street',
    url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
    subdomains: '0123',
    maxNativeZoom: 20,
    attribution: '© Google Maps',
    className: '',
  },
  dark: {
    name: 'Dark',
    url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
    subdomains: '0123',
    maxNativeZoom: 20,
    attribution: '© Google Maps',
    className: 'lifelink-dark-tiles',
  },
  satellite: {
    name: 'Satellite',
    url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    subdomains: '0123',
    maxNativeZoom: 20,
    attribution: '© Google Satellite',
    className: '',
  },
} as const;

type MapStyleKey = keyof typeof TILE_LAYERS;

const FALLBACK_URLS = [
  {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    subdomains: '',
    maxNativeZoom: 16,
  },
  {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    subdomains: '',
    maxNativeZoom: 17,
  },
];

function hasValidCoords(coords: any): coords is [number, number] {
  return (
    Array.isArray(coords) &&
    coords.length >= 2 &&
    Number.isFinite(Number(coords[0])) &&
    Number.isFinite(Number(coords[1])) &&
    (Number(coords[0]) !== 0 || Number(coords[1]) !== 0)
  );
}

export function LiveMapView({
  donors = [],
  requests = [],
  userLocation,
  donorLocations = {},
  radiusKm = 10,
  height = '520px',
  interactivePinMode = false,
  focusPoint = null,
  onMapClick,
}: LiveMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const leafletRef = useRef<any>(null);
  const layerGroupRef = useRef<any>(null);
  const tileLayerRef = useRef<any>(null);
  const overlayLayerRef = useRef<any>(null);
  const lastCenteredKeyRef = useRef<string | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const interactiveRef = useRef(interactivePinMode);
  const [mapReady, setMapReady] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapStyleKey>('street');

  onMapClickRef.current = onMapClick;
  interactiveRef.current = interactivePinMode;

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;

    async function initLeaflet() {
      if (typeof window === 'undefined' || !containerRef.current || mapRef.current) return;

      const L = (await import('leaflet')).default;
      if (cancelled || !containerRef.current) return;

      leafletRef.current = L;

      const initLat = userLocation?.lat ?? 20.5937;
      const initLng = userLocation?.lng ?? 78.9629;
      const initZoom = userLocation ? 15 : 5;

      const map = L.map(containerRef.current, {
        center: [initLat, initLng],
        zoom: initZoom,
        zoomControl: false,
      });

      mapRef.current = map;
      layerGroupRef.current = L.layerGroup().addTo(map);
      L.control.zoom({ position: 'bottomright' }).addTo(map);

      map.on('click', (e: any) => {
        if (interactiveRef.current && onMapClickRef.current && e?.latlng) {
          onMapClickRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
        }
      });

      setMapReady(true);

      setTimeout(() => {
        map.invalidateSize();
      }, 150);

      if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          mapRef.current?.invalidateSize();
        });
        resizeObserver.observe(containerRef.current);
      }
    }

    initLeaflet();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      layerGroupRef.current = null;
      tileLayerRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  // Attach / switch crisp high-zoom Street / Dark / Satellite tile layer with failover
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!mapReady || !L || !map) return;

    const cfg = TILE_LAYERS[mapStyle];
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    if (overlayLayerRef.current) {
      map.removeLayer(overlayLayerRef.current);
      overlayLayerRef.current = null;
    }

    let fallbackIdx = 0;
    let errorCount = 0;

    const attachBase = (
      url: string,
      attribution: string,
      subdomains: string,
      maxNativeZoom: number,
      className: string
    ) => {
      if (!mapRef.current) return;
      if (tileLayerRef.current) mapRef.current.removeLayer(tileLayerRef.current);
      errorCount = 0;
      const layer = L.tileLayer(url, {
        attribution,
        maxZoom: 20,
        maxNativeZoom,
        ...(subdomains ? { subdomains } : {}),
        ...(className ? { className } : {}),
      });
      layer.on('tileerror', () => {
        errorCount += 1;
        if (errorCount >= 4 && fallbackIdx < FALLBACK_URLS.length) {
          const next = FALLBACK_URLS[fallbackIdx++];
          if (next && next.url !== url) {
            attachBase(next.url, '© Esri', next.subdomains, next.maxNativeZoom, className);
          }
        }
      });
      tileLayerRef.current = layer.addTo(mapRef.current);
    };

    attachBase(cfg.url, cfg.attribution, cfg.subdomains, cfg.maxNativeZoom, cfg.className);
  }, [mapReady, mapStyle]);

  // Re-draw markers and circles whenever locations or filters update
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!mapReady || !L || !map || !group) return;

    group.clearLayers();

    if (userLocation) {
      const { lat, lng, accuracy, address, source } = userLocation;

      // Search radius circle
      if (radiusKm > 0) {
        L.circle([lat, lng], {
          radius: radiusKm * 1000,
          color: 'rgba(239, 68, 68, 0.45)',
          fillColor: 'rgba(239, 68, 68, 0.06)',
          weight: 1.5,
        }).addTo(group);
      }

      // Exact GPS accuracy ring when GPS accuracy is known
      if (accuracy && accuracy > 0) {
        L.circle([lat, lng], {
          radius: accuracy,
          color: '#60a5fa',
          fillColor: 'rgba(59, 130, 246, 0.16)',
          weight: 1.5,
        }).addTo(group);
      }

      const userIcon = L.divIcon({
        html: `<div style="position:relative;width:20px;height:20px;display:flex;align-items:center;justify-content:center;">
          <div style="position:absolute;width:24px;height:24px;border-radius:50%;background:rgba(59,130,246,0.35);"></div>
          <div style="width:14px;height:14px;background:#3b82f6;border:3px solid #fff;border-radius:50%;box-shadow:0 0 12px rgba(59,130,246,0.95)"></div>
        </div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
        className: '',
      });

      const labelSource =
        source === 'gps' ? 'Exact GPS' : source === 'search' ? 'Searched Pin' : source === 'manual' ? 'Pinned Spot' : source === 'profile' ? 'Saved Profile' : 'Approx';

      L.marker([lat, lng], { icon: userIcon, zIndexOffset: 1000 })
        .addTo(group)
        .bindPopup(
          `<div style="min-width:170px">
            <b>📍 Your Location (${labelSource})</b><br/>
            ${address ? `<span>${address}</span><br/>` : ''}
            <small>${lat.toFixed(6)}, ${lng.toFixed(6)}${accuracy ? ` (±${accuracy}m)` : ''}</small>
          </div>`
        );

      const centerKey = `${lat.toFixed(4)},${lng.toFixed(4)},${source || ''}`;
      if (!lastCenteredKeyRef.current || (source === 'gps' && !lastCenteredKeyRef.current.endsWith(',gps'))) {
        map.setView([lat, lng], accuracy && accuracy < 150 ? 16 : 14);
        lastCenteredKeyRef.current = centerKey;
      }
    }

    // Donor markers
    donors.forEach((donor: any) => {
      if (!hasValidCoords(donor?.location?.coordinates)) return;
      const [lng, lat] = donor.location.coordinates;
      const icon = L.divIcon({
        html: `<div style="background:linear-gradient(135deg,#ef4444,#b91c1c);color:white;padding:4px 8px;border-radius:20px;font-size:11px;font-weight:700;white-space:nowrap;border:1px solid rgba(255,255,255,0.4);box-shadow:0 0 10px rgba(220,38,38,0.6)">${donor.bloodGroup || '?'}</div>`,
        className: '',
        iconAnchor: [20, 14],
      });
      L.marker([lat, lng], { icon })
        .addTo(group)
        .bindPopup(
          `<b>🩸 ${donor.name || 'Donor'}</b><br/>Blood: ${donor.bloodGroup || '?'}<br/>Donations: ${donor.totalDonations || 0}<br/><small>${lat.toFixed(5)}, ${lng.toFixed(5)}</small>`
        );
    });

    // Blood request markers
    requests.forEach((req: any) => {
      if (!hasValidCoords(req?.location?.coordinates)) return;
      const [lng, lat] = req.location.coordinates;
      const color = req.priority === 'critical' ? '#ef4444' : req.priority === 'high' ? '#f97316' : '#eab308';
      const icon = L.divIcon({
        html: `<div style="background:${color};color:white;padding:5px 9px;border-radius:10px;font-size:11px;font-weight:800;white-space:nowrap;border:2px solid #fff;box-shadow:0 0 14px ${color}90">🏥 ${req.bloodGroup || ''}</div>`,
        className: '',
        iconAnchor: [26, 15],
      });
      L.marker([lat, lng], { icon })
        .addTo(group)
        .bindPopup(
          `<b>🏥 ${req.hospitalName || 'Hospital'}</b><br/>Blood: ${req.bloodGroup} (${req.unitsRequired || 1} units)<br/>${req.location?.address ? `<small>${req.location.address}</small><br/>` : ''}<small>${lat.toFixed(5)}, ${lng.toFixed(5)}</small>`
        );
    });

    // Live Socket.IO tracked donor markers
    Object.entries(donorLocations).forEach(([, loc]: any) => {
      if (!hasValidCoords(loc?.coordinates)) return;
      const [lng, lat] = loc.coordinates;
      const icon = L.divIcon({
        html: `<div style="width:12px;height:12px;background:#22c55e;border:2px solid #fff;border-radius:50%;box-shadow:0 0 10px rgba(34,197,94,0.9)"></div>`,
        iconSize: [12, 12],
        iconAnchor: [6, 6],
        className: '',
      });
      L.marker([lat, lng], { icon })
        .addTo(group)
        .bindPopup(`<b>🟢 ${loc.name || 'Live User'}</b> (Live)<br/>Blood: ${loc.bloodGroup || '?'}<br/><small>${lat.toFixed(5)}, ${lng.toFixed(5)}</small>`);
    });
  }, [mapReady, donors, requests, userLocation, donorLocations, radiusKm]);

  // Smooth pan/zoom when user clicks Re-center, Search result, or sidebar item
  useEffect(() => {
    if (!mapReady || !mapRef.current || !focusPoint) return;
    mapRef.current.flyTo([focusPoint.lat, focusPoint.lng], focusPoint.zoom ?? 16, { duration: 0.7 });
  }, [mapReady, focusPoint]);

  return (
    <div style={{ width: '100%', height, position: 'relative' }}>
      <style>{`.lifelink-dark-tiles { filter: invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%); }`}</style>
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: '100%',
          borderRadius: '16px',
          background: '#0a0a0f',
          cursor: interactivePinMode ? 'crosshair' : 'grab',
        }}
      />
      {mapReady && (
        <div
          style={{ position: 'absolute', top: 12, left: 12, zIndex: 1000 }}
          className="flex items-center gap-1 bg-slate-950/85 backdrop-blur-md p-1 rounded-xl border border-white/15 shadow-lg"
        >
          {(['street', 'dark', 'satellite'] as MapStyleKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setMapStyle(key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                mapStyle === key
                  ? 'bg-red-600 text-white shadow'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              {TILE_LAYERS[key].name}
            </button>
          ))}
        </div>
      )}
      {!mapReady && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0a0a0f] text-slate-400 text-sm rounded-2xl">
          Initializing map...
        </div>
      )}
    </div>
  );
}
