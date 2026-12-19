import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import countryNames from '../assets/data/country-names.json';

export type City = {
  id: string;
  name: string;
  cc: string;
  lon: number;
  lat: number;
  pop: number;
  cap: boolean;
  key: string;
};

export const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const countryName = (cc: string) =>
  (countryNames as Record<string, string>)[cc] ?? cc;

let cities: City[] = [];
let byId = new Map<string, City>();
const grid = new Map<string, City[]>();
let loading: Promise<void> | null = null;

/** Loads the 135 000 towns (pop. ≥ 1 000) bundled with the app, sorted by population. */
export function loadCities(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      const asset = Asset.fromModule(require('../assets/data/cities.txt'));
      await asset.downloadAsync();
      const text = await new File(asset.localUri ?? asset.uri).text();
      const out: City[] = [];
      for (const l of text.split('\n')) {
        const r = l.split('|');
        if (r.length < 6) continue;
        const c: City = {
          id: r[0], name: r[1], cc: r[2], lon: +r[3], lat: +r[4], pop: +r[5],
          cap: r[6] === '1', key: norm(r[1]),
        };
        out.push(c);
        const k = Math.floor(c.lat) + ':' + Math.floor(c.lon);
        let cell = grid.get(k);
        if (!cell) grid.set(k, (cell = []));
        cell.push(c);
      }
      cities = out;
      byId = new Map(out.map((c) => [c.id, c]));
    })();
  }
  return loading;
}

export const citiesReady = () => cities.length > 0;
export const getCity = (id: string) => byId.get(id);

/** Nearest town to a point, within maxKm. */
export function nearestCity(lat: number, lon: number, maxKm = 12): City | null {
  let best: City | null = null;
  let bd = maxKm;
  const cl = Math.cos((lat * Math.PI) / 180);
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const cell = grid.get(Math.floor(lat) + a + ':' + (Math.floor(lon) + b));
      if (!cell) continue;
      for (const c of cell) {
        const d = Math.hypot((c.lat - lat) * 111.2, (c.lon - lon) * 111.2 * cl);
        if (d < bd) { bd = d; best = c; }
      }
    }
  return best;
}

export type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

/** Towns to show for a map region: the largest ones first, more as you zoom in. */
export function citiesInRegion(r: Region, max = 220): City[] {
  const minLat = r.latitude - r.latitudeDelta / 2, maxLat = r.latitude + r.latitudeDelta / 2;
  let minLon = r.longitude - r.longitudeDelta / 2, maxLon = r.longitude + r.longitudeDelta / 2;
  const wrap = minLon < -180 || maxLon > 180;
  const inLon = (lon: number) =>
    wrap ? lon >= ((minLon + 540) % 360) - 180 || lon <= ((maxLon + 540) % 360) - 180 : lon >= minLon && lon <= maxLon;
  const out: City[] = [];
  for (const c of cities) {
    if (c.lat < minLat || c.lat > maxLat || !inLon(c.lon)) continue;
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

export function searchCities(q: string, limit = 12): City[] {
  const s = norm(q.trim());
  if (s.length < 2) return [];
  const hits: City[] = [];
  for (const c of cities) if (c.key.startsWith(s) && hits.push(c) >= limit) return hits;
  for (const c of cities) if (!c.key.startsWith(s) && c.key.includes(s) && hits.push(c) >= limit) break;
  return hits;
}
