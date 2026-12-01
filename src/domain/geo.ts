const EARTH_RADIUS_KM = 6371.0088;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export function bboxAround(lat: number, lon: number, radiusKm: number): BBox {
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * Math.max(Math.cos(rad(lat)), 0.01));
  return { south: lat - dLat, west: lon - dLon, north: lat + dLat, east: lon + dLon };
}

/**
 * Clé de cache d'une zone de recherche : centre arrondi à ~1 km et rayon arrondi au km supérieur.
 * Deux recherches proches réutilisent ainsi le même résultat.
 */
export function searchAreaKey(lat: number, lon: number, radiusKm: number): { key: string; lat: number; lon: number; radiusKm: number } {
  const rLat = Math.round(lat * 100) / 100;
  const rLon = Math.round(lon * 100) / 100;
  const r = Math.ceil(radiusKm) + 1;
  return { key: `${rLat.toFixed(2)}:${rLon.toFixed(2)}:${r}`, lat: rLat, lon: rLon, radiusKm: r };
}
