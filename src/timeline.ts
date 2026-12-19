import { City, nearestCity } from './cities';

/** One town found in a Google Maps Timeline export. */
export type Found = { city: City; stops: boolean; count: number; first: number | null };

const RX = /^\s*(?:geo:)?\s*(-?\d{1,2}(?:\.\d+)?)°?\s*,\s*(-?\d{1,3}(?:\.\d+)?)°?\s*$/;

function toTime(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    if (/^\d{12,}$/.test(v)) return +v;
    const t = Date.parse(v);
    return isNaN(t) ? null : t;
  }
  return null;
}

/** Walks any of the three export formats (phone Timeline.json, Takeout Semantic, Takeout Records). */
function extractPoints(json: unknown, acc: (lat: number, lon: number, t: number | null, visit: boolean) => void) {
  const stack: [unknown, number | null, boolean][] = [[json, null, false]];
  while (stack.length) {
    const [node, t0, isVisit] = stack.pop()!;
    if (Array.isArray(node)) { for (const x of node) stack.push([x, t0, isVisit]); continue; }
    if (!node || typeof node !== 'object') continue;
    const o = node as Record<string, any>;
    const t = toTime(o.startTime ?? o.timestamp ?? o.timestampMs ?? o.duration?.startTimestamp ?? o.duration?.startTimestampMs) ?? t0;
    const la = o.latitudeE7 ?? o.latE7, lo = o.longitudeE7 ?? o.lngE7;
    if (typeof la === 'number' && typeof lo === 'number') acc(la / 1e7, lo / 1e7, t, isVisit);
    for (const k in o) {
      const v = o[k];
      if (typeof v === 'string') {
        const m = v.length < 60 && RX.exec(v);
        if (m) acc(+m[1], +m[2], t, isVisit || k === 'placeLocation');
      } else if (v && typeof v === 'object') stack.push([v, t, isVisit || k === 'visit' || k === 'placeVisit']);
    }
  }
}

export function parseTimeline(text: string): { found: Found[]; points: number } {
  const json = JSON.parse(text);
  const pts = new Map<string, { lat: number; lon: number; t: number | null; v: boolean; n: number }>();
  extractPoints(json, (lat, lon, t, v) => {
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const k = lat.toFixed(2) + ',' + lon.toFixed(2);
    const o = pts.get(k);
    if (o) { o.n++; o.v ||= v; if (t && (!o.t || t < o.t)) o.t = t; }
    else pts.set(k, { lat, lon, t, v, n: 1 });
  });
  const byCity = new Map<string, Found>();
  for (const p of pts.values()) {
    const c = nearestCity(p.lat, p.lon);
    if (!c) continue;
    const r = byCity.get(c.id) ?? { city: c, stops: false, count: 0, first: null };
    r.count += p.n;
    r.stops ||= p.v;
    if (p.t && (!r.first || p.t < r.first)) r.first = p.t;
    byCity.set(c.id, r);
  }
  const found = [...byCity.values()].sort((a, b) => Number(b.stops) - Number(a.stops) || b.count - a.count);
  return { found, points: pts.size };
}
