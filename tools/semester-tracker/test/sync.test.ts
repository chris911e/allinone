import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.ts';
import { sampleState } from './fixtures/sample.ts';
import { BACKUP_KEY, SERVER_KEY, SYNC_KEY, createSync, validateServerUrl } from '../src/sync.ts';
import type { ConflictChoice, ConflictInfo, SyncStatus } from '../src/sync.ts';
import type { State } from '../src/types.ts';

const TOKEN = 't'.repeat(40);
const URL_ = 'https://tracker.test';

/** In-memory stand-in for the API: same version rules as server/ (409 on a stale base version). */
function fakeServer() {
  const srv = { version: 0, state: null as unknown, online: true, requests: [] as string[], token: TOKEN };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const method = init?.method ?? 'GET';
    srv.requests.push(method);
    if (!srv.online) throw new TypeError('Failed to fetch');
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    assert.equal(String(input), `${URL_}/api/state`);
    if ((init?.headers as Record<string, string>).Authorization !== `Bearer ${srv.token}`) return json(401, { error: { code: 'unauthorized', message: 'Token fehlt oder ist ungültig.' } });
    if (method === 'GET') return json(200, { version: srv.version, state: srv.state });
    const body = JSON.parse(init!.body as string);
    if (body.version !== srv.version) return json(409, { error: { code: 'version_conflict', message: 'Konflikt', current_version: srv.version } });
    srv.version++;
    srv.state = structuredClone(body.state);
    return json(200, { version: srv.version });
  };
  return { srv, fetch };
}

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    map: m,
  };
}

/** One browser: its own storage, store and sync engine, wired like main.ts does it. */
function device(fetch: typeof globalThis.fetch, { storage = memoryStorage(), choice = 'server' as ConflictChoice } = {}) {
  const store = createStore({ storage, seed: sampleState });
  const conflicts: ConflictInfo[] = [];
  const statuses: SyncStatus[] = [];
  const sync = createSync({
    store, storage, fetch, debounceMs: 5,
    resolveConflict: async (info) => { conflicts.push(info); return choice; },
    onStatus: (s) => statuses.push(s),
  });
  store.subscribe((_, meta) => sync.onCommit(meta));
  const rename = (name: string) => store.commit((s: State) => { s.semesters[0].name = name; });
  return { store, sync, storage, conflicts, statuses, rename };
}

const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

test('validateServerUrl: https anywhere, http only for localhost, no credentials or query', () => {
  assert.equal(validateServerUrl(' https://x.example.ch/tracker/ '), 'https://x.example.ch/tracker');
  assert.equal(validateServerUrl('http://localhost:8000'), 'http://localhost:8000');
  assert.equal(validateServerUrl('http://127.0.0.1:8000/'), 'http://127.0.0.1:8000');
  for (const bad of ['http://x.example.ch', 'ftp://x', 'nonsense', 'https://u:p@x.ch', 'https://x.ch/?a=1', 'javascript:alert(1)']) {
    assert.throws(() => validateServerUrl(bad), Error, bad);
  }
});

test('without a server nothing is sent and status is off', async () => {
  const { srv, fetch } = fakeServer();
  const d = device(fetch);
  await d.sync.start();
  d.rename('X');
  await settle();
  assert.equal(d.sync.status, 'off');
  assert.deepEqual(srv.requests, []);
});

test('connect to an empty server uploads the local data', async () => {
  const { srv, fetch } = fakeServer();
  const d = device(fetch);
  await d.sync.connect(URL_, TOKEN);
  assert.equal(srv.version, 1);
  assert.deepEqual(srv.state, d.store.get());
  assert.equal(d.sync.status, 'synced');
  assert.deepEqual(JSON.parse(d.storage.getItem(SYNC_KEY)!), { version: 1, dirty: false });
  assert.deepEqual(JSON.parse(d.storage.getItem(SERVER_KEY)!), { url: URL_, token: TOKEN });
});

test('connect rejects a wrong token and an unreachable server without saving anything', async () => {
  const { srv, fetch } = fakeServer();
  const d = device(fetch);
  await assert.rejects(d.sync.connect(URL_, 'wrong'), /Token ungültig/);
  srv.online = false;
  await assert.rejects(d.sync.connect(URL_, TOKEN), /nicht erreichbar/);
  await assert.rejects(d.sync.connect('http://evil.example', TOKEN), /https/);
  assert.equal(d.storage.getItem(SERVER_KEY), null);
  assert.equal(d.sync.status, 'off');
});

test('local edits are pushed after the debounce, several edits in one request', async () => {
  const { srv, fetch } = fakeServer();
  const d = device(fetch);
  await d.sync.connect(URL_, TOKEN);
  srv.requests.length = 0;
  d.rename('A');
  d.rename('B');
  d.rename('C');
  await settle();
  assert.deepEqual(srv.requests, ['PUT']);
  assert.equal(srv.version, 2);
  assert.equal((srv.state as State).semesters[0].name, 'C');
});

test('a second device that never synced asks which data wins; "server" backs up local data first', async () => {
  const { srv, fetch } = fakeServer();
  const a = device(fetch);
  await a.sync.connect(URL_, TOKEN);
  a.rename('Von A');
  await settle();

  const b = device(fetch, { choice: 'server' });
  b.rename('Lokal auf B');
  await b.sync.connect(URL_, TOKEN);
  assert.deepEqual(b.conflicts, [{ serverVersion: 2, neverSynced: true }]);
  assert.equal(b.store.get().semesters[0].name, 'Von A');
  assert.equal(JSON.parse(b.storage.getItem(BACKUP_KEY)!).state.semesters[0].name, 'Lokal auf B');
  assert.equal(srv.version, 2); // taking the server data sends nothing back
  assert.equal(b.sync.status, 'synced');
});

test('choosing "local" overwrites the server, which keeps counting versions', async () => {
  const { srv, fetch } = fakeServer();
  const a = device(fetch);
  await a.sync.connect(URL_, TOKEN);
  const b = device(fetch, { choice: 'local' });
  b.rename('B gewinnt');
  await b.sync.connect(URL_, TOKEN);
  assert.equal(srv.version, 2);
  assert.equal((srv.state as State).semesters[0].name, 'B gewinnt');
});

test('a clean device pulls newer server data on the next sync, without echoing it back', async () => {
  const { srv, fetch } = fakeServer();
  const a = device(fetch);
  await a.sync.connect(URL_, TOKEN);
  const b = device(fetch, { storage: memoryStorage({ [SERVER_KEY]: JSON.stringify({ url: URL_, token: TOKEN }) }), choice: 'server' });
  await b.sync.start();
  a.rename('Neu von A');
  await settle();
  srv.requests.length = 0;
  await b.sync.syncNow();
  assert.equal(b.store.get().semesters[0].name, 'Neu von A');
  await settle();
  assert.deepEqual(srv.requests, ['GET']);
});

test('concurrent edits on two devices: the later push gets a conflict instead of overwriting', async () => {
  const { srv, fetch } = fakeServer();
  const a = device(fetch);
  await a.sync.connect(URL_, TOKEN);
  const b = device(fetch, { choice: 'server' });
  await b.sync.connect(URL_, TOKEN); // b adopts the server data
  a.rename('A');
  await settle();
  b.rename('B');
  await settle();
  assert.equal(b.conflicts.length, 2); // connect (never synced) + the stale push
  assert.deepEqual(b.conflicts[1], { serverVersion: 2, neverSynced: false });
  assert.equal(b.store.get().semesters[0].name, 'A');
  assert.equal((srv.state as State).semesters[0].name, 'A');
});

test('dismissing a conflict pauses sync and keeps local changes until syncNow()', async () => {
  const { srv, fetch } = fakeServer();
  const a = device(fetch);
  await a.sync.connect(URL_, TOKEN);
  const b = device(fetch, { choice: null });
  b.rename('B lokal');
  await b.sync.connect(URL_, TOKEN);
  assert.equal(b.sync.status, 'conflict');
  srv.requests.length = 0;
  b.rename('B noch mehr');
  await settle();
  assert.deepEqual(srv.requests, []); // paused
  assert.equal(b.store.get().semesters[0].name, 'B noch mehr');
  assert.equal(JSON.parse(b.storage.getItem(SYNC_KEY)!).dirty, true);
});

test('offline: edits stay local and dirty, and go out once the server is back', async () => {
  const { srv, fetch } = fakeServer();
  const d = device(fetch);
  await d.sync.connect(URL_, TOKEN);
  srv.online = false;
  d.rename('Offline bearbeitet');
  await settle();
  assert.equal(d.sync.status, 'offline');
  assert.equal(JSON.parse(d.storage.getItem(SYNC_KEY)!).dirty, true);
  srv.online = true;
  await d.sync.syncNow();
  assert.equal(d.sync.status, 'synced');
  assert.equal((srv.state as State).semesters[0].name, 'Offline bearbeitet');
});

test('sync state survives a reload: unsent changes from last session are pushed on start', async () => {
  const { srv, fetch } = fakeServer();
  const d = device(fetch);
  await d.sync.connect(URL_, TOKEN);
  srv.online = false;
  d.rename('Vor dem Neuladen');
  await settle();
  srv.online = true;
  const reloaded = device(fetch, { storage: memoryStorage(Object.fromEntries(d.storage.map)) });
  d.sync.disconnect(); // the old tab is gone: stop its retry timer (its own storage copy only)
  await reloaded.sync.start();
  assert.equal((srv.state as State).semesters[0].name, 'Vor dem Neuladen');
  assert.equal(reloaded.conflicts.length, 0);
});

test('a revoked token stops syncing with status unauthorized', async () => {
  const { srv, fetch } = fakeServer();
  const d = device(fetch);
  await d.sync.connect(URL_, TOKEN);
  srv.token = 'rotated'.repeat(6);
  d.rename('X');
  await settle();
  assert.equal(d.sync.status, 'unauthorized');
});

test('disconnect forgets server and token but keeps the data', async () => {
  const { fetch } = fakeServer();
  const d = device(fetch);
  await d.sync.connect(URL_, TOKEN);
  d.rename('Bleibt');
  d.sync.disconnect();
  assert.equal(d.storage.getItem(SERVER_KEY), null);
  assert.equal(d.storage.getItem(SYNC_KEY), null);
  assert.equal(d.sync.status, 'off');
  assert.equal(d.sync.url, null);
  assert.equal(d.store.get().semesters[0].name, 'Bleibt');
});
