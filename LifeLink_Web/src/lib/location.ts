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
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&zoom=18`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data?.display_name) return data.display_name;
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
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=${limit}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
      .filter((item: any) => Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lon)))
      .map((item: any) => ({
        lat: parseFloat(item.lat),
        lng: parseFloat(item.lon),
        address: item.display_name || q,
      }));
  } catch {
    return [];
  }
}
