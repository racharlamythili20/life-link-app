// src/utils/geocode.ts
import * as Location from 'expo-location';

export interface GeocodeResult {
  lat: number;
  lng: number;
  address: string;
}

export async function reverseGeocodeAndroid(lat: number, lng: number): Promise<string> {
  try {
    const geos = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    const g = geos?.[0];
    const formatted = [g?.name, g?.street, g?.subregion || g?.district, g?.city, g?.region]
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .join(', ');
    if (formatted) return formatted;
  } catch {}

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?location=${lng},${lat}&f=json`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const addr = data?.address?.LongLabel || data?.address?.Match_addr;
      if (addr) return addr;
    }
  } catch {}

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const p = data?.features?.[0]?.properties;
      if (p) {
        const parts = [p.name, p.street, p.city || p.district, p.state, p.country].filter(Boolean);
        if (parts.length > 0) return parts.join(', ');
      }
    }
  } catch {}

  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export async function searchPlacesAndroid(query: string, limit = 5): Promise<GeocodeResult[]> {
  const q = query.trim();
  if (!q) return [];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(q)}&f=json&maxLocations=${limit}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const candidates = data?.candidates;
      if (Array.isArray(candidates) && candidates.length > 0) {
        return candidates
          .filter((c: any) => Number.isFinite(Number(c?.location?.y)) && Number.isFinite(Number(c?.location?.x)))
          .map((c: any) => ({
            lat: Number(c.location.y),
            lng: Number(c.location.x),
            address: c.address || q,
          }));
      }
    }
  } catch {}

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const features = data?.features;
      if (Array.isArray(features)) {
        return features
          .filter((f: any) => Array.isArray(f?.geometry?.coordinates) && f.geometry.coordinates.length >= 2)
          .map((f: any) => {
            const p = f.properties || {};
            const label = [p.name, p.street, p.city || p.county || p.state, p.country].filter(Boolean).join(', ') || q;
            return {
              lat: Number(f.geometry.coordinates[1]),
              lng: Number(f.geometry.coordinates[0]),
              address: label,
            };
          });
      }
    }
  } catch {}

  return [];
}
