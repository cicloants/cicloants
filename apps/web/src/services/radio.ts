export interface RadioStation {
  uuid: string;
  name: string;
  url: string;
  tags: string;
  bitrate: number;
  country: string;
}

const SEARCH_TIMEOUT_MS = 8000;
const RADIO_BROWSER_MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
];

/**
 * Radio di partenza (preferite finché chi usa l'app non le toglie), disponibili anche se Radio Browser non risponde.
 * Nota: Radio Onda Rossa trasmette in OGG/Vorbis, che Safari su iPhone non riproduce.
 */
export const FALLBACK_STATIONS: RadioStation[] = [
  {
    uuid: 'fav-onda-rossa',
    name: 'Radio Onda Rossa',
    url: 'https://s.streampunk.cc/ondarossa.ogg',
    tags: 'indipendente, roma, informazione',
    bitrate: 0,
    country: 'Italy',
  },
  {
    uuid: 'fav-rai-r3',
    name: 'Rai Radio 3',
    url: 'https://icestreaming.rai.it/3.mp3',
    tags: 'cultura, classica, jazz',
    bitrate: 128,
    country: 'Italy',
  },
  {
    uuid: 'fav-radio-quar',
    name: 'Radio Quar',
    // Stream a 128 kbps invece di 320: ~55 MB/ora di dati mobili invece di ~140
    url: 'https://radioquar.com/radio/8000/radio128.mp3',
    tags: 'indipendente, musica',
    bitrate: 128,
    country: 'Italy',
  },
];

/** Preferite di partenza: Radio Onda Rossa, Rai Radio 3, Radio Quar. Si possono togliere e aggiungerne altre. */
export const DEFAULT_FAVORITES: RadioStation[] = FALLBACK_STATIONS.filter((s) => s.uuid.startsWith('fav-'));

/** Stessa stazione = stesso indirizzo dello stream (gli id cambiano tra le nostre e Radio Browser). */
export function sameStation(a: RadioStation, b: RadioStation): boolean {
  return a.url === b.url;
}

export type RadioState = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

/**
 * Motore Radio Web basato su Radio Browser API (gratuita e open source).
 * Include supporto MediaSession (controlli auricolari/lock screen), riconnessione e audio ducking.
 */
export class RadioEngine {
  private audio = new Audio();
  private stations: RadioStation[] = [...FALLBACK_STATIONS];
  private favorites: RadioStation[] = [...DEFAULT_FAVORITES];
  private currentIdx = 0;

  /**
   * Imposta le preferite: stanno sempre in testa all'elenco (⏮/⏭ le scorrono per prime), seguite dai
   * risultati dell'ultima ricerca o dalle stazioni di riserva. Restituisce l'elenco aggiornato.
   */
  setFavorites(favorites: RadioStation[], others: RadioStation[] = this.stations): RadioStation[] {
    const current = this.stations[this.currentIdx];
    this.favorites = favorites.slice();
    const rest = others.filter((o) => !this.favorites.some((f) => sameStation(f, o)));
    this.stations = [...this.favorites, ...rest];
    const idx = current ? this.stations.findIndex((s) => sameStation(s, current)) : -1;
    this.currentIdx = idx >= 0 ? idx : 0;
    return this.stations;
  }
  private baseVolume = 0.85;
  private duckTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private shouldPlay = false;
  private state: RadioState = 'idle';

  onStateChange?: (state: RadioState, station: RadioStation | null, errorMsg?: string) => void;

  constructor() {
    this.audio.preload = 'none';
    // Niente crossOrigin: alcune radio libere (es. Onda Rossa) non inviano header CORS
    // e il volume/ducking funziona comunque senza Web Audio.
    this.audio.volume = this.baseVolume;

    this.audio.addEventListener('playing', () => {
      this.setState('playing');
      this.updateMediaSession();
    });
    this.audio.addEventListener('waiting', () => this.setState('loading'));
    this.audio.addEventListener('pause', () => {
      if (!this.shouldPlay) this.setState('paused');
    });
    this.audio.addEventListener('error', () => {
      if (!this.shouldPlay) return;
      this.setState('error', 'Segnale perso, riconnessione...');
      if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = window.setTimeout(() => {
        if (this.shouldPlay) this.playCurrent();
      }, 4000);
    });

    this.bindMediaSession();
  }

  getStations(): RadioStation[] {
    return this.stations;
  }

  getCurrentStation(): RadioStation | null {
    return this.stations[this.currentIdx] || null;
  }

  getState(): RadioState {
    return this.state;
  }

  setVolume(vol: number): void {
    this.baseVolume = Math.max(0, Math.min(1, vol));
    if (!this.duckTimer) {
      this.audio.volume = this.baseVolume;
    }
  }

  /** Abbassa temporaneamente la radio mentre parla la voce guida del navigatore. */
  duck(durationMs = 3200): void {
    if (this.state !== 'playing') return;
    if (this.duckTimer) window.clearTimeout(this.duckTimer);
    this.audio.volume = this.baseVolume * 0.2;
    this.duckTimer = window.setTimeout(() => {
      this.audio.volume = this.baseVolume;
      this.duckTimer = null;
    }, durationMs);
  }

  async searchStations(query: string, countryCode = 'IT'): Promise<RadioStation[]> {
    const params = new URLSearchParams({
      limit: '15',
      hidebroken: 'true',
      order: 'clickcount',
      reverse: 'true',
      bitrateMax: '160',
    });
    if (query.trim()) params.set('name', query.trim());
    if (countryCode) params.set('countrycode', countryCode);

    for (const mirror of RADIO_BROWSER_MIRRORS) {
      try {
        // Se un server di Radio Browser non risponde entro 8 s si passa al successivo
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), SEARCH_TIMEOUT_MS);
        const res = await fetch(`${mirror}/json/stations/search?${params.toString()}`, { signal: ctrl.signal }).finally(() =>
          window.clearTimeout(timer)
        );
        if (!res.ok) continue;
        const rows = (await res.json()) as Array<{
          stationuuid: string;
          name: string;
          url_resolved?: string;
          url: string;
          tags: string;
          bitrate: number;
          country: string;
        }>;
        const httpsOnly = rows
          .filter((r) => (r.url_resolved || r.url).startsWith('https://'))
          .map((r) => ({
            uuid: r.stationuuid,
            name: r.name.trim() || 'Radio',
            url: r.url_resolved || r.url,
            tags: r.tags || '',
            bitrate: r.bitrate || 0,
            country: r.country || '',
          }));
        if (httpsOnly.length > 0) {
          // Le preferite restano sempre in testa, seguite dai risultati della ricerca
          return this.setFavorites(this.favorites, httpsOnly);
        }
      } catch {
        // Prova il mirror successivo
      }
    }
    return this.stations;
  }

  selectAndPlay(uuid: string): void {
    const idx = this.stations.findIndex((s) => s.uuid === uuid);
    if (idx >= 0) this.currentIdx = idx;
    this.playCurrent();
  }

  toggle(): void {
    if (this.shouldPlay && (this.state === 'playing' || this.state === 'loading')) {
      this.pause();
    } else {
      this.playCurrent();
    }
  }

  next(): void {
    if (this.stations.length === 0) return;
    this.currentIdx = (this.currentIdx + 1) % this.stations.length;
    if (this.shouldPlay) this.playCurrent();
    else this.onStateChange?.(this.state, this.getCurrentStation());
  }

  prev(): void {
    if (this.stations.length === 0) return;
    this.currentIdx = (this.currentIdx - 1 + this.stations.length) % this.stations.length;
    if (this.shouldPlay) this.playCurrent();
    else this.onStateChange?.(this.state, this.getCurrentStation());
  }

  pause(): void {
    this.shouldPlay = false;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.audio.pause();
    this.setState('paused');
  }

  private playCurrent(): void {
    const station = this.getCurrentStation();
    if (!station) return;
    // Formato non supportato (es. OGG/Vorbis di Radio Onda Rossa su iPhone): lo si dice subito,
    // invece di riprovare all'infinito con "Segnale perso"
    if (/\.og[ga](\?|$)/i.test(station.url) && !this.audio.canPlayType('audio/ogg; codecs="vorbis"')) {
      this.shouldPlay = false;
      this.setState('error', 'Questo telefono non riproduce il formato di questa radio (OGG): scegline un’altra.');
      return;
    }
    this.shouldPlay = true;
    this.setState('loading');
    this.audio.src = station.url;
    this.audio.volume = this.baseVolume;
    this.audio.play().catch((err) => {
      if (!this.shouldPlay) return;
      this.setState('error', err instanceof Error ? err.message : 'Riproduzione bloccata');
    });
  }

  private setState(state: RadioState, errorMsg?: string): void {
    this.state = state;
    this.onStateChange?.(state, this.getCurrentStation(), errorMsg);
  }

  private bindMediaSession(): void {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => this.playCurrent());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('nexttrack', () => this.next());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.prev());
    } catch {
      // Non tutti i browser supportano ogni action
    }
  }

  private updateMediaSession(): void {
    if (!('mediaSession' in navigator)) return;
    const st = this.getCurrentStation();
    if (!st) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: st.name,
      artist: 'CicloAnts Radio',
      album: st.tags || st.country,
    });
  }
}
