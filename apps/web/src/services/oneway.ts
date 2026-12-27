/**
 * Sensi unici e piste ciclabili di OpenStreetMap lungo la scia della colonia, da Overpass (solo le
 * strade entro 12 m dalle tracce: si inviano le tracce della colonia, non la posizione né la
 * partenza/destinazione). Tra i sensi unici sono escluse le strade dove le bici possono andare nei due
 * sensi (oneway:bicycle=no, corsie ciclabili in controsenso).
 */
import type { OnewayWay } from '../core/contraflow';
import type { LatLng } from '../core/types';

/** Server principale e un ripiego (più lento): [indirizzo, attesa massima in ms]. */
const ENDPOINTS: Array<[string, number]> = [
  ['https://overpass-api.de/api/interpreter', 12_000],
  ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 30_000],
];

/** Un punto ogni ~25 m basta per il filtro "vicino alla linea". */
function thin(pts: LatLng[], every = 3): LatLng[] {
  return pts.filter((_, i) => i % every === 0 || i === pts.length - 1);
}

/** Vie di OpenStreetMap lungo la scia: sensi unici (per l'avviso contromano) e piste ciclabili. */
export interface OsmAlong {
  oneways: OnewayWay[];
  cycleways: OnewayWay[];
}

type OsmTags = Record<string, string>;

/** Senso unico anche per le bici (non lo sono le vie con doppio senso ciclabile). */
export function isOnewayForBikes(t: OsmTags): boolean {
  const oneway = /^(yes|1|-1|true)$/.test(t.oneway ?? '') || t.junction === 'roundabout';
  return oneway && t['oneway:bicycle'] !== 'no' && !/opposite/.test(t.cycleway ?? '');
}

/** Pista ciclabile ufficiale: le stesse vie disegnate in viola sulla mappa. */
export function isCycleway(t: OsmTags): boolean {
  return t.highway === 'cycleway' || t.bicycle === 'designated';
}

export async function fetchOsmAlong(trails: LatLng[][]): Promise<OsmAlong> {
  const lines = trails
    .filter((t) => t.length >= 2)
    .map((t) => thin(t).map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(','));
  if (lines.length === 0) return { oneways: [], cycleways: [] };
  const around = lines.map((l) => `way(around:12,${l})[highway];`).join('');
  const query = `[out:json][timeout:20];(${around})->.w;
(way.w[oneway~"^(yes|1|-1|true)$"]; way.w[junction=roundabout]; way.w[highway=cycleway]; way.w[bicycle=designated];)->.r;
.r out tags geom;`;
  for (const [url, timeoutMs] of ENDPOINTS) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        elements: Array<{ type: string; tags?: OsmTags; geometry?: Array<{ lat: number; lon: number }> }>;
      };
      const out: OsmAlong = { oneways: [], cycleways: [] };
      for (const e of data.elements) {
        if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
        const tags = e.tags ?? {};
        const pts = e.geometry.map((g) => ({ lat: g.lat, lng: g.lon }));
        if (isCycleway(tags)) out.cycleways.push({ pts });
        // oneway=-1: il verso consentito è opposto al disegno della via
        if (isOnewayForBikes(tags)) out.oneways.push({ pts: tags.oneway === '-1' ? pts.slice().reverse() : pts });
      }
      return out;
    } catch {
      // si prova il prossimo server
    }
  }
  throw new Error('Dati OpenStreetMap non disponibili');
}
