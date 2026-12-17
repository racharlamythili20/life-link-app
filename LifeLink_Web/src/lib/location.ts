// src/lib/location.ts

export interface ExactCoords {
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  source?: 'gps' | 'profile' | 'search' | 'manual' | 'fallback';
}

export function extractProfileLocation(user: any): ExactCoords | null {
  const coords = user?.location?.coordinates;
  if (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(Number(coords[0])) &&
    Number.isFinite(Number(coords[1])) &&
    (Number(coords[0]) !== 0 || Number(coords[1]) !== 0)
  ) {
    return {
      lat: Number(coords[1]),
      lng: Number(coords[0]),
      address: user?.location?.address || undefined,
      source: 'profile',
    };
  }
  return null;
}

export function getExactBrowserPosition(timeoutMs = 10000): Promise<ExactCoords> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      return reject(new Error('Geolocation not supported by this browser'));
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
          source: 'gps',
        });
      },
      (err) => {
        reject(new Error(err?.message || 'Unable to retrieve exact location'));
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 0,
      }
    );
  });
}

export function watchExactBrowserPosition(
  onUpdate: (coords: ExactCoords) => void,
  onError?: (err: GeolocationPositionError) => void
): () => void {
  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    return () => {};
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      onUpdate({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Math.round(pos.coords.accuracy || 0),
        source: 'gps',
      });
    },
    (err) => {
      onError?.(err);
    },
    {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 15000,
    }
  );

  return () => {
    navigator.geolocation.clearWatch(watchId);
  };
}

export async function reverseGeocodeCoords(lat: number, lng: number): Promise<string> {
  // 1. Keyless ArcGIS reverse geocode (works reliably from localhost & HTTPS)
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

  // 2. Keyless Photon (Komoot) reverse geocode fallback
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
      const props = data?.features?.[0]?.properties;
      if (props) {
        const parts = [props.name, props.street, props.city || props.district, props.state, props.country].filter(Boolean);
        if (parts.length > 0) return parts.join(', ');
      }
    }
  } catch {}

  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export async function searchPlacesNominatim(
  query: string,
  limit = 5
): Promise<Array<{ lat: number; lng: number; address: string }>> {
  const q = query.trim();
  if (!q) return [];

  // 1. Keyless ArcGIS World GeocodeServer (reliable from localhost & production)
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

  // 2. Keyless Photon (Komoot) fallback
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
