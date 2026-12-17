// Server sync: the API in server/ is the source of truth, localStorage stays the offline cache.
// Pushes ~1 s after each change, pulls on start / when the tab becomes visible / when back online.
// Versions (optimistic concurrency) prevent silent overwrites: a conflict asks the user which data wins.
import type { Store } from './store.ts';
import type { CommitMeta, State } from './types.ts';

export const SERVER_KEY = 'semester-tracker:server';
export const SYNC_KEY = 'semester-tracker:sync';
export const BACKUP_KEY = 'semester-tracker:backup';

export interface ServerConfig { url: string; token: string }
export type SyncStatus = 'off' | 'syncing' | 'synced' | 'offline' | 'conflict' | 'unauthorized' | 'error';
export type ConflictChoice = 'server' | 'local' | null;
export interface ConflictInfo { serverVersion: number; neverSynced: boolean }

/** Version of the server state the local state is based on, and whether there are unsent changes. */
interface SyncMeta { version: number | null; dirty: boolean }
interface Remote { version: number; state: unknown }

type ErrorKind = 'offline' | 'unauthorized' | 'conflict' | 'throttled' | 'server' | 'rejected';

export class SyncError extends Error {
  kind: ErrorKind;
  currentVersion: number | null;
  constructor(kind: ErrorKind, message: string, currentVersion: number | null = null) {
    super(message);
    this.kind = kind;
    this.currentVersion = currentVersion;
  }
}

export const STATUS_TEXT: Record<SyncStatus, string> = {
  off: 'Sync aus',
  syncing: 'Synchronisiere …',
  synced: 'Synchronisiert',
  offline: 'Offline: Änderungen werden später übertragen',
  conflict: 'Konflikt: bitte auflösen',
  unauthorized: 'Token ungültig',
  error: 'Sync-Fehler',
};

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Normalized base URL, or an Error with a German message. Plain http only for localhost (the token would travel in clear text). */
export function validateServerUrl(input: string): string {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error('Keine gültige URL, z. B. https://tracker.example.ch'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error('Nur https:// (http:// nur für localhost), sonst wäre das Token unverschlüsselt unterwegs.');
  }
  if (url.username || url.password) throw new Error('Zugangsdaten gehören nicht in die URL.');
  if (url.search || url.hash) throw new Error('Die URL darf keine ?- oder #-Teile haben.');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export interface SyncDeps {
  store: Store;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  fetch: typeof fetch;
  /** Ask the user which data wins. null = decide later (sync pauses until syncNow()). */
  resolveConflict: (info: ConflictInfo) => Promise<ConflictChoice>;
  onStatus?: (status: SyncStatus, detail: string) => void;
  debounceMs?: number;
  timeoutMs?: number;
}

export type Sync = ReturnType<typeof createSync>;

export function createSync({ store, storage, fetch: fetchFn, resolveConflict, onStatus, debounceMs = 1000, timeoutMs = 15000 }: SyncDeps) {
  const read = <T>(key: string): T | null => {
    try { return JSON.parse(storage.getItem(key) ?? 'null') as T | null; } catch { return null; }
  };
  let config = read<ServerConfig>(SERVER_KEY);
  let meta: SyncMeta = read<SyncMeta>(SYNC_KEY) ?? { version: null, dirty: false };
  let status: SyncStatus = config ? 'syncing' : 'off';
  let detail = '';
  let busy = false;
  let again = false;
  let paused = false; // after a dismissed conflict: no automatic syncs until syncNow()
  let gen = 0; // bumped on every local change, so a change during a push keeps the state dirty
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 2000;

  const setStatus = (s: SyncStatus, d = '') => {
    status = s;
    detail = d;
    onStatus?.(s, d);
  };
  const saveMeta = () => storage.setItem(SYNC_KEY, JSON.stringify(meta));

  async function request(cfg: ServerConfig, method: 'GET' | 'PUT', body?: unknown): Promise<any> {
    let res: Response;
    try {
      res = await fetchFn(`${cfg.url}/api/state`, {
        method,
        headers: { Authorization: `Bearer ${cfg.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new SyncError('offline', 'Server nicht erreichbar');
    }
    let data: any = null;
    try { data = await res.json(); } catch { /* empty or non-JSON body */ }
    if (res.ok) return data;
    const message: string = data?.error?.message ?? `HTTP ${res.status}`;
    const kind: ErrorKind = res.status === 401 ? 'unauthorized' : res.status === 409 ? 'conflict' : res.status === 429 ? 'throttled' : res.status >= 500 ? 'server' : 'rejected';
    if (kind === 'rejected') console.error('Server hat die Daten abgelehnt', data?.error);
    throw new SyncError(kind, message, typeof data?.error?.current_version === 'number' ? data.error.current_version : null);
  }

  const getRemote = async (cfg: ServerConfig): Promise<Remote> => {
    const data = await request(cfg, 'GET');
    if (typeof data?.version !== 'number') throw new SyncError('server', 'Unerwartete Antwort vom Server');
    return data as Remote;
  };

  function applyServer(remote: Remote) {
    store.replace(remote.state, { undoable: false, source: 'server' });
    meta = { version: remote.version, dirty: false };
    saveMeta();
  }

  function backupLocal() {
    try { storage.setItem(BACKUP_KEY, JSON.stringify({ savedAt: new Date().toISOString(), state: store.get() })); } catch { /* quota: not fatal */ }
  }

  async function push(cfg: ServerConfig, base: number): Promise<void> {
    const sent = gen;
    let version: number;
    try {
      ({ version } = await request(cfg, 'PUT', { version: base, state: store.get() satisfies State }));
    } catch (e) {
      if (e instanceof SyncError && e.kind === 'conflict') return conflict(cfg, await getRemote(cfg), false);
      throw e;
    }
    meta = { version, dirty: gen !== sent };
    saveMeta();
    if (meta.dirty) again = true;
    else setStatus('synced');
  }

  async function conflict(cfg: ServerConfig, remote: Remote, neverSynced: boolean): Promise<void> {
    setStatus('conflict');
    const choice = await resolveConflict({ serverVersion: remote.version, neverSynced });
    if (config !== cfg) return; // disconnected meanwhile
    if (choice === 'server') {
      backupLocal();
      applyServer(remote);
      setStatus('synced');
    } else if (choice === 'local') {
      meta = { version: remote.version, dirty: true };
      saveMeta();
      await push(cfg, remote.version); // the server keeps the overwritten version in its history
    } else {
      paused = true;
    }
  }

  async function step(cfg: ServerConfig): Promise<void> {
    setStatus('syncing');
    if (meta.dirty && meta.version !== null) return push(cfg, meta.version);
    const before = gen;
    const remote = await getRemote(cfg);
    if (gen !== before) { again = true; return; } // edited while loading: push that first (a conflict then asks)
    if (remote.version === 0) return push(cfg, 0); // empty server: first upload of this device's data
    if (meta.version === null) return conflict(cfg, remote, true); // server has data this device never saw
    if (remote.version !== meta.version) applyServer(remote);
    setStatus('synced');
  }

  function handleError(e: unknown) {
    const err = e instanceof SyncError ? e : null;
    if (!err) {
      console.error('Sync fehlgeschlagen', e);
      setStatus('error', e instanceof Error ? e.message : String(e));
      return;
    }
    if (err.kind === 'unauthorized') { setStatus('unauthorized', err.message); return; }
    if (err.kind === 'rejected') { setStatus('error', err.message); return; } // retrying would fail the same way
    setStatus(err.kind === 'offline' ? 'offline' : 'error', err.message);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { void sync(); }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60_000);
  }

  async function sync(): Promise<void> {
    const cfg = config;
    if (!cfg || paused) return;
    if (busy) { again = true; return; }
    busy = true;
    clearTimeout(retryTimer);
    try {
      await step(cfg);
      if (status !== 'offline' && status !== 'error') retryDelay = 2000;
    } catch (e) {
      handleError(e);
    } finally {
      busy = false;
      if (again && status !== 'unauthorized') { again = false; void sync(); }
    }
  }

  /** Store subscriber: remember local changes and push them soon. */
  function onCommit(commitMeta: CommitMeta) {
    if (!config || commitMeta.source === 'server') return;
    gen++;
    if (!meta.dirty) { meta = { ...meta, dirty: true }; saveMeta(); }
    if (paused) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { void sync(); }, debounceMs);
  }

  return {
    get status() { return status; },
    get detail() { return detail; },
    /** Server URL when configured (the token is never handed out). */
    get url() { return config?.url ?? null; },
    onCommit,
    /** Initial sync plus triggers: tab visible again, network back. */
    start() {
      if (typeof window !== 'undefined') {
        window.addEventListener('online', () => { void sync(); });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync(); });
      }
      return sync();
    },
    /** Manual sync; also resumes after a dismissed conflict. */
    syncNow() {
      paused = false;
      return sync();
    },
    /** Check URL and token against the server, then save them and sync. Throws with a German message. */
    async connect(urlInput: string, tokenInput: string) {
      const cfg = { url: validateServerUrl(urlInput), token: tokenInput.trim() };
      if (!cfg.token) throw new Error('Token fehlt.');
      try {
        await getRemote(cfg);
      } catch (e) {
        if (e instanceof SyncError && e.kind === 'unauthorized') throw new Error('Token ungültig.');
        if (e instanceof SyncError && e.kind === 'offline') throw new Error('Server nicht erreichbar (URL, CORS-Einstellung oder Netzwerk prüfen).');
        throw e;
      }
      config = cfg;
      storage.setItem(SERVER_KEY, JSON.stringify(cfg));
      meta = { version: null, dirty: false };
      saveMeta();
      paused = false;
      return sync();
    },
    /** Forget server and token. The local data stays. */
    disconnect() {
      config = null;
      clearTimeout(pushTimer);
      clearTimeout(retryTimer);
      storage.removeItem(SERVER_KEY);
      storage.removeItem(SYNC_KEY);
      meta = { version: null, dirty: false };
      paused = false;
      setStatus('off');
    },
  };
}
