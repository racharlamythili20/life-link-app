// src/screens/MapScreen.tsx
import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ScrollView, ActivityIndicator, Alert, Keyboard
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import api from '../services/api';
import { useAuthStore } from '../store/authStore';
import { useSocketStore } from '../store/socketStore';
import { LEAFLET_CSS, LEAFLET_JS } from '../utils/leafletBundle';
import { reverseGeocodeAndroid, searchPlacesAndroid } from '../utils/geocode';

const BLOOD_GROUPS = ['All', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

interface ExactLoc {
  latitude: number;
  longitude: number;
  accuracy?: number;
  address?: string;
  isExact?: boolean;
}

export default function MapScreen({ navigation }: any) {
  const { user, updateUser } = useAuthStore();
  const { updateLocation, donorLocations, socket } = useSocketStore();
  const webViewRef = useRef<WebView>(null);
  const watchSubRef = useRef<Location.LocationSubscription | null>(null);
  const lastSavedRef = useRef<{ lat: number; lng: number } | null>(null);
  const centeredOnExactRef = useRef(false);
  const pinModeRef = useRef(false);

  const [userLocation, setUserLocation] = useState<ExactLoc | null>(() => {
    const coords = (user as any)?.location?.coordinates;
    if (Array.isArray(coords) && coords.length === 2 && (coords[0] !== 0 || coords[1] !== 0)) {
      return {
        latitude: Number(coords[1]),
        longitude: Number(coords[0]),
        address: (user as any)?.location?.address || undefined,
        isExact: false,
      };
    }
    return null;
  });
  const [donors, setDonors] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pinMode, setPinMode] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string>('Acquiring exact GPS...');
  const [selectedFilter, setSelectedFilter] = useState('All');
  const [mapStyle, setMapStyle] = useState<'street' | 'dark' | 'satellite'>('street');
  const [radius] = useState(25);
  const [selectedMarker, setSelectedMarker] = useState<any>(null);
  const [webViewReady, setWebViewReady] = useState(false);

  pinModeRef.current = pinMode;

  const persistCoords = useCallback(
    async (lat: number, lng: number, address?: string) => {
      updateLocation(lat, lng);
      const prev = lastSavedRef.current;
      const moved =
        !prev || Math.abs(prev.lat - lat) > 0.0002 || Math.abs(prev.lng - lng) > 0.0002;
      if (!moved) return;
      lastSavedRef.current = { lat, lng };
      if (user) {
        updateUser({
          location: {
            type: 'Point',
            coordinates: [lng, lat],
            address: address || (user as any)?.location?.address || '',
          },
        } as any);
        api.put('/donors/location', { lat, lng, address: address || '' }).catch(() => {});
      }
    },
    [user, updateLocation, updateUser]
  );

  const fetchNearby = useCallback(
    async (lat: number, lng: number, filterGroup: string) => {
      try {
        const bg = filterGroup !== 'All' ? `&bloodGroup=${encodeURIComponent(filterGroup)}` : '';
        const [donorRes, reqRes, allReqRes] = await Promise.all([
          api.get(`/donors/nearby?lat=${lat}&lng=${lng}&radius=${radius}${bg}&limit=50`).catch(() => ({ data: { donors: [] } })),
          api.get(`/requests?lat=${lat}&lng=${lng}&radius=${radius}&status=active${bg}&limit=30`).catch(() => ({ data: { requests: [] } })),
          api.get(`/requests?status=active${bg}&limit=30`).catch(() => ({ data: { requests: [] } })),
        ]);

        setDonors(donorRes.data?.donors || []);

        const reqMap = new Map();
        [...(reqRes.data?.requests || []), ...(allReqRes.data?.requests || [])].forEach((r: any) => {
          if (r?._id) reqMap.set(r._id, r);
        });
        setRequests(Array.from(reqMap.values()));
      } catch {}
      setLoading(false);
    },
    [radius]
  );

  const applyExactFix = useCallback(
    async (
      lat: number,
      lng: number,
      accuracy: number | undefined,
      isExact: boolean,
      forceCenter = false,
      knownAddress?: string
    ) => {
      const address = knownAddress || (isExact ? await reverseGeocodeAndroid(lat, lng) : undefined);
      setUserLocation((prev) => ({
        latitude: lat,
        longitude: lng,
        accuracy,
        address: address || prev?.address,
        isExact,
      }));
      setGpsStatus(
        isExact
          ? `${address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`}${accuracy ? ` (±${Math.round(accuracy)}m)` : ''}`
          : 'Refining exact GPS...'
      );
      persistCoords(lat, lng, address);
      fetchNearby(lat, lng, selectedFilter);

      if ((forceCenter || (isExact && !centeredOnExactRef.current)) && webViewRef.current) {
        if (isExact) centeredOnExactRef.current = true;
        webViewRef.current.injectJavaScript(
          `if (window.centerMap) window.centerMap(${lat}, ${lng}, ${accuracy && accuracy < 150 ? 16 : 15}); true;`
        );
      }
    },
    [fetchNearby, persistCoords, selectedFilter]
  );

  const acquireExactGps = useCallback(
    async (forceCenter = false) => {
      setLocating(true);
      try {
        const servicesOn = await Location.hasServicesEnabledAsync().catch(() => true);
        if (!servicesOn) {
          setGpsStatus('Device GPS is OFF — turn on Location or search a place');
        }

        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setGpsStatus('Location denied — search place or grant GPS permission');
          const fallback = userLocation || { latitude: 13.0827, longitude: 80.2707, isExact: false };
          if (!userLocation) setUserLocation(fallback);
          await fetchNearby(fallback.latitude, fallback.longitude, selectedFilter);
          setLocating(false);
          return;
        }

        const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 120000 }).catch(() => null);
        if (lastKnown?.coords && !userLocation) {
          await applyExactFix(
            lastKnown.coords.latitude,
            lastKnown.coords.longitude,
            lastKnown.coords.accuracy ?? undefined,
            false,
            forceCenter
          );
        }

        const getFix = async (accuracy: Location.Accuracy, ms: number) => {
          const p = Location.getCurrentPositionAsync({ accuracy });
          const t = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
          return (await Promise.race([p, t])) as Location.LocationObject;
        };

        let fresh: Location.LocationObject | null = null;
        try {
          fresh = await getFix(Location.Accuracy.BestForNavigation, 10000);
        } catch {
          fresh = await getFix(Location.Accuracy.Balanced, 6000).catch(() => null);
        }

        if (fresh?.coords) {
          await applyExactFix(
            fresh.coords.latitude,
            fresh.coords.longitude,
            fresh.coords.accuracy ?? undefined,
            true,
            forceCenter
          );
        } else if (!userLocation && !lastKnown?.coords) {
          const fallback = { latitude: 13.0827, longitude: 80.2707, isExact: false };
          setUserLocation(fallback);
          setGpsStatus('GPS weak indoors — search exact place or tap 📌');
          await fetchNearby(fallback.latitude, fallback.longitude, selectedFilter);
        }
      } catch {
        setLoading(false);
      } finally {
        setLocating(false);
      }
    },
    [applyExactFix, fetchNearby, selectedFilter, userLocation]
  );

  const handlePlaceSearch = async () => {
    const q = searchQuery.trim();
    if (!q || searching) return;
    Keyboard.dismiss();
    setSearching(true);
    try {
      const hits = await searchPlacesAndroid(q, 1);
      if (!hits[0]) {
        Alert.alert('Not Found', 'Could not find that place. Try adding city or landmark name.');
      } else {
        await applyExactFix(hits[0].lat, hits[0].lng, undefined, true, true, hits[0].address);
      }
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    acquireExactGps(true);

    Location.requestForegroundPermissionsAsync()
      .then(({ status }) => {
        if (status !== 'granted') return null;
        return Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 8000, distanceInterval: 10 },
          (loc) => {
            if (loc?.coords && !pinModeRef.current) {
              applyExactFix(
                loc.coords.latitude,
                loc.coords.longitude,
                loc.coords.accuracy ?? undefined,
                true,
                false
              );
            }
          }
        );
      })
      .then((sub) => {
        if (sub) watchSubRef.current = sub;
      })
      .catch(() => {});

    return () => {
      watchSubRef.current?.remove();
    };
  }, []);

  useEffect(() => {
    if (userLocation) {
      fetchNearby(userLocation.latitude, userLocation.longitude, selectedFilter);
    }
  }, [selectedFilter]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => {
      if (userLocation) {
        fetchNearby(userLocation.latitude, userLocation.longitude, selectedFilter);
      }
    };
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
  }, [socket, userLocation, selectedFilter, fetchNearby]);

  const serializedPayload = useMemo(() => {
    return {
      userLocation: userLocation
        ? {
            lat: userLocation.latitude,
            lng: userLocation.longitude,
            accuracy: userLocation.accuracy || 0,
            address: userLocation.address || '',
            isExact: !!userLocation.isExact,
          }
        : { lat: 13.0827, lng: 80.2707, accuracy: 0, address: '', isExact: false },
      radiusMeters: radius * 1000,
      donors: donors.map((d) => ({
        _id: d._id,
        name: d.name,
        bloodGroup: d.bloodGroup,
        totalDonations: d.totalDonations || 0,
        coords: d.location?.coordinates || [0, 0],
      })),
      requests: requests.map((r) => ({
        _id: r._id,
        hospitalName: r.hospitalName,
        patientName: r.patientName,
        bloodGroup: r.bloodGroup,
        unitsRequired: r.unitsRequired,
        priority: r.priority,
        address: r.location?.address || '',
        coords: r.location?.coordinates || [0, 0],
      })),
      live: Object.entries(donorLocations).map(([id, l]: any) => ({
        id,
        name: l?.name || 'Live Donor',
        bloodGroup: l?.bloodGroup || '?',
        coords: l?.coordinates || [0, 0],
      })),
    };
  }, [userLocation, donors, requests, donorLocations, radius]);

  const syncWebViewState = useCallback(() => {
    if (!webViewRef.current || !webViewReady) return;
    const payloadJson = JSON.stringify(serializedPayload);
    webViewRef.current.injectJavaScript(
      `if (window.updateMapState) window.updateMapState(${payloadJson}); true;`
    );
  }, [serializedPayload, webViewReady]);

  useEffect(() => {
    syncWebViewState();
  }, [syncWebViewState]);

  const mapHtml = useMemo(() => {
    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <style>${LEAFLET_CSS}</style>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #0f172a; }
    .leaflet-container { background: #0f172a; font-family: sans-serif; }
    .lifelink-dark-tiles { filter: invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%); }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>${LEAFLET_JS}</script>
  <script>
    (function() {
      if (typeof L === 'undefined') {
        document.getElementById('map').innerHTML = '<div style="color:#f87171;padding:24px;text-align:center;">Map engine unavailable</div>';
        return;
      }

      var map = L.map('map', { zoomControl: false, attributionControl: true }).setView([13.0827, 80.2707], 14);
      var layerGroup = L.layerGroup().addTo(map);
      var stylesMap = {
        street: {
          url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
          subdomains: '0123',
          maxNativeZoom: 20,
          className: '',
          attribution: '© Google Maps'
        },
        dark: {
          url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
          subdomains: '0123',
          maxNativeZoom: 20,
          className: 'lifelink-dark-tiles',
          attribution: '© Google Maps'
        },
        satellite: {
          url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
          subdomains: '0123',
          maxNativeZoom: 20,
          className: '',
          attribution: '© Google Satellite'
        }
      };
      var fallbacks = [
        { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 16 },
        { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 17 }
      ];
      var fIdx = 0;
      var tileErrs = 0;
      var tileLayer = null;

      function attachTileUrl(url, subdomains, maxNativeZoom, className, attribution) {
        if (tileLayer) { map.removeLayer(tileLayer); tileLayer = null; }
        tileErrs = 0;
        var opts = { maxZoom: 20, maxNativeZoom: maxNativeZoom || 20, attribution: attribution || '© Google' };
        if (subdomains) opts.subdomains = subdomains;
        if (className) opts.className = className;
        tileLayer = L.tileLayer(url, opts);
        tileLayer.on('tileerror', function() {
          tileErrs++;
          if (tileErrs >= 4 && fIdx < fallbacks.length) {
            var next = fallbacks[fIdx++];
            if (next && next.url !== url) {
              attachTileUrl(next.url, '', next.maxNativeZoom, className, '© Esri');
            }
          }
        });
        tileLayer.addTo(map);
      }

      window.setMapLayer = function(key) {
        var cfg = stylesMap[key] || stylesMap.street;
        fIdx = 0;
        attachTileUrl(cfg.url, cfg.subdomains, cfg.maxNativeZoom, cfg.className, cfg.attribution);
      };

      window.setMapLayer('street');

      map.on('click', function(e) {
        if (e && e.latlng && window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'map_click',
            lat: e.latlng.lat,
            lng: e.latlng.lng
          }));
        }
      });

      var hasCentered = false;
      window.centerMap = function(lat, lng, zoom) {
        map.flyTo([lat, lng], zoom || 16, { animate: true, duration: 0.7 });
        hasCentered = true;
      };

      function validCoords(c) {
        return Array.isArray(c) && c.length >= 2 && (Number(c[0]) !== 0 || Number(c[1]) !== 0);
      }

      window.updateMapState = function(state) {
        if (!state) return;
        layerGroup.clearLayers();

        var u = state.userLocation;
        if (u && (u.lat !== 0 || u.lng !== 0)) {
          if (state.radiusMeters > 0) {
            L.circle([u.lat, u.lng], {
              radius: state.radiusMeters,
              color: 'rgba(220,38,38,0.45)',
              fillColor: 'rgba(220,38,38,0.06)',
              weight: 1.5
            }).addTo(layerGroup);
          }
          if (u.accuracy && u.accuracy > 0) {
            L.circle([u.lat, u.lng], {
              radius: u.accuracy,
              color: '#60a5fa',
              fillColor: 'rgba(59,130,246,0.18)',
              weight: 1.5
            }).addTo(layerGroup);
          }
          var userIcon = L.divIcon({
            html: '<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;"><div style="position:absolute;width:24px;height:24px;border-radius:50%;background:rgba(59,130,246,0.35)"></div><div style="width:14px;height:14px;background:#3b82f6;border:3px solid #fff;border-radius:50%;box-shadow:0 0 12px rgba(59,130,246,0.95)"></div></div>',
            iconSize: [22, 22], iconAnchor: [11, 11], className: ''
          });
          L.marker([u.lat, u.lng], { icon: userIcon, zIndexOffset: 1000 })
            .addTo(layerGroup)
            .bindPopup('<b>📍 You (' + (u.isExact ? 'Exact Location' : 'Saved') + ')</b><br>' + (u.address || '') + '<br><small>' + u.lat.toFixed(6) + ', ' + u.lng.toFixed(6) + '</small>');

          if (!hasCentered || (u.isExact && !window._centeredExact)) {
            map.setView([u.lat, u.lng], u.accuracy && u.accuracy < 150 ? 16 : 15);
            hasCentered = true;
            if (u.isExact) window._centeredExact = true;
          }
        }

        (state.donors || []).forEach(function(d) {
          if (!validCoords(d.coords)) return;
          var icon = L.divIcon({
            html: '<div style="background:#7f1d1d;color:#fecaca;border:2px solid #ef4444;border-radius:12px;padding:3px 7px;font-size:11px;font-weight:800;white-space:nowrap;">' + (d.bloodGroup || '?') + '</div>',
            className: '', iconAnchor: [16, 12]
          });
          L.marker([d.coords[1], d.coords[0]], { icon: icon }).addTo(layerGroup).on('click', function() {
            window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'donor', data: d }));
          });
        });

        var pColors = { critical: '#ef4444', high: '#f97316', medium: '#eab308', low: '#3b82f6' };
        (state.requests || []).forEach(function(r) {
          if (!validCoords(r.coords)) return;
          var c = pColors[r.priority] || '#ef4444';
          var icon = L.divIcon({
            html: '<div style="background:' + c + ';color:#fff;border:2px solid #fff;border-radius:10px;padding:4px 8px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 0 12px ' + c + '">🏥 ' + (r.bloodGroup || '') + '</div>',
            className: '', iconAnchor: [24, 14]
          });
          L.marker([r.coords[1], r.coords[0]], { icon: icon }).addTo(layerGroup).on('click', function() {
            window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'request', data: r }));
          });
        });

        (state.live || []).forEach(function(l) {
          if (!validCoords(l.coords)) return;
          var icon = L.divIcon({
            html: '<div style="width:12px;height:12px;background:#22c55e;border:2px solid #fff;border-radius:50%;box-shadow:0 0 10px #22c55e"></div>',
            iconSize: [12, 12], iconAnchor: [6, 6], className: ''
          });
          L.marker([l.coords[1], l.coords[0]], { icon: icon }).addTo(layerGroup);
        });

        setTimeout(function() { map.invalidateSize(); }, 80);
      };
    })();
  </script>
</body>
</html>`;
  }, []);

  const handleWebViewMessage = async (event: any) => {
    try {
      const payload = JSON.parse(event.nativeEvent.data);
      if (payload.type === 'request') {
        const fullReq = requests.find(r => r._id === payload.data._id) || payload.data;
        navigation.navigate('RequestDetail', { request: fullReq, requestId: fullReq._id });
      } else if (payload.type === 'donor') {
        setSelectedMarker({ type: 'donor', data: payload.data });
      } else if (payload.type === 'map_click' && pinModeRef.current && payload.lat && payload.lng) {
        setPinMode(false);
        await applyExactFix(payload.lat, payload.lng, undefined, true, true);
      }
    } catch {}
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.header}>
        <Text style={styles.headerTitle}>🗺 Live Donor Map</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity
            onPress={() => {
              const next = !pinMode;
              setPinMode(next);
              if (next) {
                Alert.alert('Set Pin Mode', 'Tap anywhere on the map to pin your exact location.');
              }
            }}
            style={[styles.pinChip, pinMode && styles.pinChipActive]}
          >
            <Text style={[styles.pinChipText, pinMode && { color: '#fca5a5' }]}>
              {pinMode ? '📌 Tap Map' : '📌 Pin'}
            </Text>
          </TouchableOpacity>
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>{locating ? 'GPS...' : 'LIVE'}</Text>
          </View>
        </View>
      </SafeAreaView>

      {/* Search Place Bar */}
      <View style={styles.searchRow}>
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          onSubmitEditing={handlePlaceSearch}
          placeholder="Search street, hospital or area..."
          placeholderTextColor="#64748b"
          returnKeyType="search"
          style={styles.searchInput}
        />
        <TouchableOpacity onPress={handlePlaceSearch} disabled={searching} style={styles.searchBtn}>
          {searching ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.searchBtnText}>Find</Text>}
        </TouchableOpacity>
      </View>

      {/* Exact GPS Location Strip */}
      <TouchableOpacity onPress={() => acquireExactGps(true)} style={styles.locationBanner} activeOpacity={0.85}>
        <Text style={styles.locationBannerText} numberOfLines={1}>
          📍 {gpsStatus}
        </Text>
        {userLocation?.isExact && (
          <Text style={styles.coordsText}>
            {userLocation.latitude.toFixed(5)}, {userLocation.longitude.toFixed(5)}
          </Text>
        )}
      </TouchableOpacity>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroll}
        contentContainerStyle={styles.filterContent}
      >
        {BLOOD_GROUPS.map(bg => (
          <TouchableOpacity
            key={bg}
            onPress={() => setSelectedFilter(bg)}
            style={[styles.filterChip, selectedFilter === bg && styles.filterChipActive]}
          >
            <Text style={[styles.filterText, selectedFilter === bg && styles.filterTextActive]}>{bg}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#ef4444" />
          <Text style={styles.loadingText}>Loading live map...</Text>
        </View>
      ) : (
        <WebView
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ html: mapHtml, baseUrl: 'https://lifelink.app/' }}
          style={styles.map}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="always"
          allowFileAccess
          onLoadEnd={() => {
            setWebViewReady(true);
            const payloadJson = JSON.stringify(serializedPayload);
            webViewRef.current?.injectJavaScript(
              `if (window.updateMapState) window.updateMapState(${payloadJson}); true;`
            );
          }}
          onMessage={handleWebViewMessage}
        />
      )}

      <View style={styles.controls}>
        <TouchableOpacity
          onPress={() => {
            const next = mapStyle === 'street' ? 'dark' : mapStyle === 'dark' ? 'satellite' : 'street';
            setMapStyle(next);
            webViewRef.current?.injectJavaScript(`if (window.setMapLayer) window.setMapLayer('${next}'); true;`);
          }}
          style={styles.controlBtn}
        >
          <Text style={{ fontSize: 16 }}>
            {mapStyle === 'street' ? '🗺' : mapStyle === 'dark' ? '🌙' : '🛰'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => acquireExactGps(true)} style={styles.controlBtn}>
          {locating ? <ActivityIndicator size="small" color="#60a5fa" /> : <Text style={{ fontSize: 22 }}>📍</Text>}
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => navigation.navigate('EmergencyModal')}
          style={[styles.controlBtn, styles.emergencyBtn]}
        >
          <Text style={{ fontSize: 22 }}>🚨</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.statsBar}>
        <View style={styles.statItem}>
          <Text style={styles.statNum}>{donors.length}</Text>
          <Text style={styles.statLbl}>Donors</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statNum}>{requests.length}</Text>
          <Text style={styles.statLbl}>Requests</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statNum}>{Object.keys(donorLocations).length}</Text>
          <Text style={styles.statLbl}>Live</Text>
        </View>
      </View>

      {selectedMarker && (
        <TouchableOpacity
          style={styles.markerPopup}
          onPress={() => setSelectedMarker(null)}
          activeOpacity={1}
        >
          <View style={styles.popupCard}>
            <Text style={styles.popupTitle}>{selectedMarker.data.name}</Text>
            <Text style={styles.popupSub}>
              Blood: {selectedMarker.data.bloodGroup} · {selectedMarker.data.totalDonations || 0} donations
            </Text>
            <TouchableOpacity
              onPress={() => setSelectedMarker(null)}
              style={styles.popupBtn}
            >
              <Text style={styles.popupBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0a0a0f' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 6 },
  headerTitle: { color: '#f1f5f9', fontSize: 18, fontWeight: '700' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pinChip: { backgroundColor: 'rgba(255,255,255,0.07)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  pinChipActive: { backgroundColor: 'rgba(220,38,38,0.25)', borderColor: '#ef4444' },
  pinChipText: { color: '#cbd5e1', fontSize: 11, fontWeight: '700' },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(239,68,68,0.1)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)' },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#ef4444' },
  liveText: { color: '#ef4444', fontSize: 10, fontWeight: '700' },
  searchRow: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 6, gap: 8 },
  searchInput: { flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, color: '#f8fafc', fontSize: 13 },
  searchBtn: { backgroundColor: '#dc2626', borderRadius: 10, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center' },
  searchBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  locationBanner: { marginHorizontal: 16, marginBottom: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: 'rgba(59,130,246,0.12)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.3)', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  locationBannerText: { color: '#93c5fd', fontSize: 12, fontWeight: '600', flex: 1 },
  coordsText: { color: '#60a5fa', fontSize: 10, fontWeight: '700' },
  filterScroll: { maxHeight: 48 },
  filterContent: { paddingHorizontal: 16, gap: 8, paddingVertical: 6 },
  filterChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  filterChipActive: { backgroundColor: 'rgba(220,38,38,0.2)', borderColor: 'rgba(220,38,38,0.5)' },
  filterText: { color: '#64748b', fontSize: 13, fontWeight: '600' },
  filterTextActive: { color: '#ef4444' },
  map: { flex: 1, backgroundColor: '#0f172a' },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#64748b', fontSize: 14 },
  controls: { position: 'absolute', right: 16, bottom: 90, gap: 12 },
  controlBtn: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#111118', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', elevation: 4 },
  emergencyBtn: { backgroundColor: '#7f1d1d', borderColor: 'rgba(220,38,38,0.4)' },
  statsBar: { flexDirection: 'row', backgroundColor: '#111118', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)', paddingVertical: 14 },
  statItem: { flex: 1, alignItems: 'center' },
  statNum: { color: '#ef4444', fontSize: 18, fontWeight: '800' },
  statLbl: { color: '#64748b', fontSize: 11, marginTop: 2 },
  statDivider: { width: 1, backgroundColor: 'rgba(255,255,255,0.08)' },
  markerPopup: { position: 'absolute', bottom: 80, left: 16, right: 16 },
  popupCard: { backgroundColor: '#111118', borderRadius: 16, padding: 16, borderWidth: 1, borderColor: 'rgba(220,38,38,0.3)', elevation: 10 },
  popupTitle: { color: '#f1f5f9', fontWeight: '700', fontSize: 16, marginBottom: 4 },
  popupSub: { color: '#64748b', fontSize: 13, marginBottom: 12 },
  popupBtn: { backgroundColor: 'rgba(220,38,38,0.2)', borderRadius: 10, paddingVertical: 10, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(220,38,38,0.4)' },
  popupBtnText: { color: '#ef4444', fontWeight: '700', fontSize: 14 },
});
