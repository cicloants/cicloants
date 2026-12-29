/**
 * Avviso "è uscito un APK nuovo" per l'app Android. Due canali:
 * - "main" (predefinito): solo le versioni principali, release GitHub normali create a mano
 *   con il workflow "Pubblica versione" (.github/workflows/release.yml);
 * - "dev": ogni modifica, la release "dev" ricreata a ogni push su main.
 * In entrambe il titolo contiene "(build N)", e N è il versionCode dell'APK: basta
 * confrontarlo con quello installato. Tutti gli APK hanno la stessa firma, quindi si passa
 * da un canale all'altro senza disinstallare.
 */
import { isNativeApp } from './geoSource';

export type UpdateChannel = 'main' | 'dev';

const REPO = 'cicloants/cicloants';
const RELEASE_API: Record<UpdateChannel, string> = {
  main: `https://api.github.com/repos/${REPO}/releases/latest`,
  dev: `https://api.github.com/repos/${REPO}/releases/tags/dev`,
};
export const RELEASE_PAGE: Record<UpdateChannel, string> = {
  main: `https://github.com/${REPO}/releases/latest`,
  dev: `https://github.com/${REPO}/releases/tag/dev`,
};
/** Nel corpo della release, le note "cosa cambia" stanno prima di questa riga. */
const NOTES_END = '\n---';
const LAST_CHECK_KEY = 'cicloants.update.lastCheck';
/**
 * A ogni apertura o ritorno in primo piano, ma non più di una volta ogni 10 minuti
 * (l'API GitHub senza login concede 60 richieste/ora per rete).
 */
const CHECK_EVERY_MS = 10 * 60_000;

export interface UpdateInfo {
  installedBuild: number;
  latestBuild: number;
  apkUrl: string;
  publishedAt: string;
  /** Nome della versione principale (es. "2.2"), vuoto per il canale dev. */
  version: string;
  /** Note "cosa cambia" (solo versioni principali). */
  notes: string;
}

/** Build installata (versionCode), o null fuori dall'app Android. */
export async function installedBuild(): Promise<number | null> {
  if (!isNativeApp()) return null;
  const { App } = await import('@capacitor/app');
  const info = await App.getInfo();
  const n = Number(info.build);
  return Number.isFinite(n) ? n : null;
}

/**
 * Controlla se c'è un APK più nuovo di quello installato.
 * `force` ignora l'intervallo minimo (pulsante "Controlla aggiornamenti").
 */
export async function checkForUpdate(channel: UpdateChannel, force = false): Promise<UpdateInfo | null> {
  const installed = await installedBuild();
  if (installed === null) return null;
  if (!force) {
    const last = Number(localStorage.getItem(LAST_CHECK_KEY) || 0);
    if (Date.now() - last < CHECK_EVERY_MS) return null;
  }
  localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));

  const res = await fetch(RELEASE_API[channel], { headers: { Accept: 'application/vnd.github+json' } });
  // Nessuna versione principale ancora pubblicata
  if (res.status === 404 && channel === 'main') return null;
  if (!res.ok) throw new Error(`GitHub non risponde (${res.status})`);
  const rel = (await res.json()) as {
    name?: string;
    published_at?: string;
    body?: string;
    tag_name?: string;
    assets?: Array<{ name: string; browser_download_url: string }>;
  };
  const m = /build\s+(\d+)/i.exec(rel.name || '');
  const apk = rel.assets?.find((a) => a.name.endsWith('.apk'));
  if (!m || !apk) return null;
  const latest = Number(m[1]);
  if (latest <= installed) return null;
  return {
    installedBuild: installed,
    latestBuild: latest,
    apkUrl: apk.browser_download_url,
    publishedAt: rel.published_at || '',
    version: channel === 'main' ? (rel.tag_name || '').replace(/^v/, '') : '',
    notes: channel === 'main' ? (rel.body || '').replace(/\r/g, '').split(NOTES_END)[0].trim() : '',
  };
}

/** Apre il download dell'APK nel browser del telefono (poi si tocca il file per installarlo). */
export async function openApkDownload(url: string): Promise<void> {
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url });
}
