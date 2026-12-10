// src/screens/MapScreen.tsx
import React, { useEffect, useState, useRef, useMemo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  ScrollView, ActivityIndicator
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import api from '../services/api';
import { useSocketStore } from '../store/socketStore';

const BLOOD_GROUPS = ['All', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export default function MapScreen({ navigation }: any) {
  const { updateLocation, donorLocations, socket } = useSocketStore();
  const webViewRef = useRef<WebView>(null);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [donors, setDonors] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedFilter, setSelectedFilter] = useState('All');
  const [radius] = useState(25);
  const [selectedMarker, setSelectedMarker] = useState<any>(null);

  useEffect(() => {
    initLocation();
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
  }, [socket, userLocation, selectedFilter]);

  const initLocation = async () => {
    let coords = { latitude: 13.0827, longitude: 80.2707 };
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const lastKnown = await Location.getLastKnownPositionAsync().catch(() => null);
        if (lastKnown?.coords) {
          coords = { latitude: lastKnown.coords.latitude, longitude: lastKnown.coords.longitude };
        } else {
          const locPromise = Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
          const timeoutPromise = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000));
          const loc: any = await Promise.race([locPromise, timeoutPromise]);
          if (loc?.coords) {
            coords = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
          }
        }
      }
    } catch {
      // Fallback safely to default coordinates without crashing
    }

    setUserLocation(coords);
    updateLocation(coords.latitude, coords.longitude);
    await fetchNearby(coords.latitude, coords.longitude, selectedFilter);

    Location.watchPositionAsync(
      { accuracy: Location.Accuracy.Balanced, timeInterval: 30000, distanceInterval: 50 },
      (loc) => {
        if (loc?.coords) {
          updateLocation(loc.coords.latitude, loc.coords.longitude);
        }
      }
    ).catch(() => {});
  };

  const fetchNearby = async (lat: number, lng: number, filterGroup: string) => {
    try {
      const bg = filterGroup !== 'All' ? `&bloodGroup=${encodeURIComponent(filterGroup)}` : '';
      const [donorRes, reqRes, allReqRes] = await Promise.all([
        api.get(`/donors/nearby?lat=${lat}&lng=${lng}&radius=${radius}${bg}&limit=50`).catch(() => ({ data: { donors: [] } })),
        api.get(`/requests?lat=${lat}&lng=${lng}&radius=${radius}&status=active&limit=30`).catch(() => ({ data: { requests: [] } })),
        api.get(`/requests?status=active${bg}&limit=30`).catch(() => ({ data: { requests: [] } })),
      ]);

      setDonors(donorRes.data?.donors || []);

      // Combine nearby + active requests so unlocated requests are still visible on map/list
      const reqMap = new Map();
      [...(reqRes.data?.requests || []), ...(allReqRes.data?.requests || [])].forEach((r: any) => {
        if (r?._id) reqMap.set(r._id, r);
      });
      setRequests(Array.from(reqMap.values()));
    } catch {}
    setLoading(false);
  };

  const centerOnUser = () => {
    if (userLocation && webViewRef.current) {
      webViewRef.current.injectJavaScript(
        `if (window.centerMap) window.centerMap(${userLocation.latitude}, ${userLocation.longitude}); true;`
      );
    }
  };

  const mapHtml = useMemo(() => {
    const centerLat = userLocation?.latitude ?? 13.0827;
    const centerLng = userLocation?.longitude ?? 80.2707;
    const serializedDonors = JSON.stringify(donors.map(d => ({
      _id: d._id,
      name: d.name,
      bloodGroup: d.bloodGroup,
      totalDonations: d.totalDonations || 0,
      coords: d.location?.coordinates || [0, 0],
    })));
    const serializedRequests = JSON.stringify(requests.map(r => ({
      _id: r._id,
      hospitalName: r.hospitalName,
      patientName: r.patientName,
      bloodGroup: r.bloodGroup,
      unitsRequired: r.unitsRequired,
      priority: r.priority,
      coords: r.location?.coordinates || [0, 0],
    })));
    const serializedLive = JSON.stringify(Object.entries(donorLocations).map(([id, l]: any) => ({
      id,
      name: l?.name || 'Live Donor',
      bloodGroup: l?.bloodGroup || '?',
      coords: l?.coordinates || [0, 0],
    })));

    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #0a0a0f; }
    .leaflet-container { background: #0a0a0f; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', { zoomControl: false }).setView([${centerLat}, ${centerLng}], 12);
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 19
    }).addTo(map);

    window.centerMap = function(lat, lng) {
      map.setView([lat, lng], 13, { animate: true });
    };

    // User location marker & radius
    var userIcon = L.divIcon({
      html: '<div style="width:16px;height:16px;background:#3b82f6;border:3px solid #fff;border-radius:50%;box-shadow:0 0 12px rgba(59,130,246,0.9)"></div>',
      iconSize: [16, 16], iconAnchor: [8, 8], className: ''
    });
    L.marker([${centerLat}, ${centerLng}], { icon: userIcon }).addTo(map);
    L.circle([${centerLat}, ${centerLng}], {
      radius: ${radius * 1000},
      color: 'rgba(220,38,38,0.4)',
      fillColor: 'rgba(220,38,38,0.06)',
      weight: 1
    }).addTo(map);

    var donors = ${serializedDonors};
    donors.forEach(function(d) {
      if (!d.coords || d.coords.length < 2 || (d.coords[0] === 0 && d.coords[1] === 0)) return;
      var icon = L.divIcon({
        html: '<div style="background:#7f1d1d;color:#fecaca;border:2px solid #ef4444;border-radius:12px;padding:3px 7px;font-size:11px;font-weight:800;white-space:nowrap;">' + (d.bloodGroup || '?') + '</div>',
        className: '', iconAnchor: [16, 12]
      });
      L.marker([d.coords[1], d.coords[0]], { icon: icon }).addTo(map).on('click', function() {
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'donor', data: d }));
      });
    });

    var reqs = ${serializedRequests};
    var pColors = { critical: '#ef4444', high: '#f97316', medium: '#eab308', low: '#3b82f6' };
    reqs.forEach(function(r) {
      var lat = (r.coords && r.coords.length >= 2 && (r.coords[0] !== 0 || r.coords[1] !== 0)) ? r.coords[1] : ${centerLat};
      var lng = (r.coords && r.coords.length >= 2 && (r.coords[0] !== 0 || r.coords[1] !== 0)) ? r.coords[0] : ${centerLng};
      var c = pColors[r.priority] || '#ef4444';
      var icon = L.divIcon({
        html: '<div style="background:' + c + ';color:#fff;border:2px solid #fff;border-radius:10px;padding:4px 8px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 0 12px ' + c + '">🏥 ' + (r.bloodGroup || '') + '</div>',
        className: '', iconAnchor: [24, 14]
      });
      L.marker([lat, lng], { icon: icon }).addTo(map).on('click', function() {
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'request', data: r }));
      });
    });

    var live = ${serializedLive};
    live.forEach(function(l) {
      if (!l.coords || l.coords.length < 2 || (l.coords[0] === 0 && l.coords[1] === 0)) return;
      var icon = L.divIcon({
        html: '<div style="width:12px;height:12px;background:#22c55e;border:2px solid #fff;border-radius:50%;box-shadow:0 0 10px #22c55e"></div>',
        iconSize: [12, 12], iconAnchor: [6, 6], className: ''
      });
      L.marker([l.coords[1], l.coords[0]], { icon: icon }).addTo(map);
    });
  </script>
</body>
</html>`;
  }, [userLocation, donors, requests, donorLocations, radius]);

  const handleWebViewMessage = (event: any) => {
    try {
      const payload = JSON.parse(event.nativeEvent.data);
      if (payload.type === 'request') {
        const fullReq = requests.find(r => r._id === payload.data._id) || payload.data;
        navigation.navigate('RequestDetail', { request: fullReq, requestId: fullReq._id });
      } else if (payload.type === 'donor') {
        setSelectedMarker({ type: 'donor', data: payload.data });
      }
    } catch {}
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.header}>
        <Text style={styles.headerTitle}>🗺 Live Donor Map</Text>
        <View style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>LIVE</Text>
        </View>
      </SafeAreaView>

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
          source={{ html: mapHtml }}
          style={styles.map}
          javaScriptEnabled
          domStorageEnabled
          onMessage={handleWebViewMessage}
        />
      )}

      <View style={styles.controls}>
        <TouchableOpacity onPress={centerOnUser} style={styles.controlBtn}>
          <Text style={{ fontSize: 22 }}>📍</Text>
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
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 10 },
  headerTitle: { color: '#f1f5f9', fontSize: 18, fontWeight: '700' },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(239,68,68,0.1)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)' },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#ef4444' },
  liveText: { color: '#ef4444', fontSize: 10, fontWeight: '700' },
  filterScroll: { maxHeight: 52 },
  filterContent: { paddingHorizontal: 16, gap: 8, paddingVertical: 8 },
  filterChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  filterChipActive: { backgroundColor: 'rgba(220,38,38,0.2)', borderColor: 'rgba(220,38,38,0.5)' },
  filterText: { color: '#64748b', fontSize: 13, fontWeight: '600' },
  filterTextActive: { color: '#ef4444' },
  map: { flex: 1, backgroundColor: '#0a0a0f' },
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
