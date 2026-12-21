import { asset } from '../config/basePath.ts';
import { PROGRESS_KEYS, validProgress, type Profile, type Progress } from './profileData.ts';

const SESSION = 'cityRider.session';
const GUEST = 'cityRider.guest';
const CACHE = 'cityRider.profile.';
type Local = Profile & { dirty?: boolean };
type State = 'ready' | 'offline' | 'expired' | 'conflict' | 'saving';
export type LoginError = 'invalid' | 'taken' | 'credentials' | 'busy' | 'offline';

let guest = '', token = '';
let current: Local | undefined;
let state: State = 'ready';
const listeners = new Set<() => void>();
export const profileState = () => state;
export const profileLogin = () => current?.login;
export function watchProfile(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function notify(next: State) {
  if (state === next) return;
  state = next;
  for (const listener of listeners) listener();
}

export function endpoint(path: string) {
  // A packaged desktop game has no embedded Next routes. Use its configured relay's site.
  if (location.hostname === 'tauri.localhost' || location.protocol === 'tauri:') {
    const base = process.env.NEXT_PUBLIC_GAME_SERVER?.trim();
    if (base) return base.replace(/\/+$/, '') + path;
    const relay = process.env.NEXT_PUBLIC_MP_URL?.trim();
    if (relay && /^wss?:\/\//.test(relay)) return new URL('.' + path, relay.replace(/^ws/, 'http')).href;
  }
  return new URL(asset(path), location.origin).href;
}

export function privateRequest(path: string, init: RequestInit = {}) {
  if (!token && !guest) throw new Error('Storage unavailable');
  return fetch(endpoint(path), {
    cache: 'no-store', signal: AbortSignal.timeout(15000), ...init,
    headers: { Authorization: token ? 'Bearer ' + token : 'Guest ' + guest, ...init.headers },
  });
}

function collectGuest() {
  const progress: Progress = {};
  for (const key of PROGRESS_KEYS) {
    const value = localStorage.getItem(key);
    if (value !== null) progress[key] = value;
  }
  return progress;
}

function cache() {
  if (!current) return;
  try { localStorage.setItem(CACHE + current.id, JSON.stringify(current)); } catch { /* still upload */ }
}

let scheduled: ReturnType<typeof setTimeout> | undefined;
function change(key: string, value: string | null) {
  if (!current) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return;
  }
  const field = key as keyof Progress;
  if (!PROGRESS_KEYS.includes(field) || (current.progress[field] ?? null) === value) return;
  if (value === null) delete current.progress[field];
  else current.progress[field] = value;
  current.dirty = true;
  cache();
  if (state === 'ready') notify('saving');
  if (!scheduled) scheduled = setTimeout(() => { scheduled = undefined; void flushProfile(); }, 600);
}

// Guest keys retain their original names. A signed-in game never writes the guest save.
export const progressStore = {
  getItem(key: string) {
    return current ? current.progress[key as keyof Progress] ?? null : localStorage.getItem(key);
  },
  setItem: (key: string, value: string) => change(key, value),
  removeItem: (key: string) => change(key, null),
};

let pending: Promise<boolean> | undefined;
export async function flushProfile(): Promise<boolean> {
  if (!current?.dirty) return true;
  if (state === 'conflict' || state === 'expired') return false;
  if (pending) return (await pending) && flushProfile();
  const local = current;
  pending = (async () => {
    notify('saving');
    try {
      while (local.dirty) {
        const progress = { ...local.progress };
        const body = JSON.stringify({ revision: local.revision, progress });
        const res = await privateRequest('/api/profile', {
          method: 'PUT', body, keepalive: new Blob([body]).size < 60000,
        });
        if (!res.ok) {
          notify(res.status === 409 ? 'conflict' : res.status === 401 ? 'expired' : 'offline');
          return false;
        }
        local.revision = (await res.json()).revision;
        local.dirty = PROGRESS_KEYS.some(key => local.progress[key] !== progress[key]);
        cache();
      }
      notify('ready');
      return true;
    } catch { notify('offline'); return false; }
  })();
  try { return await pending; } finally { pending = undefined; }
}

let starting: Promise<void> | undefined;
export function startProfile() {
  return starting ??= restore();
}

async function restore() {
  try {
    guest = localStorage.getItem(GUEST) ?? '';
    if (!/^[a-f0-9]{48}$/.test(guest)) {
      guest = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(GUEST, guest);
    }
    const saved = JSON.parse(localStorage.getItem(SESSION) ?? 'null');
    if (!saved?.token || !saved.id) return;
    token = saved.token;
    let cached: Local | null = null;
    try { cached = JSON.parse(localStorage.getItem(CACHE + saved.id) ?? 'null'); } catch { /* use the server */ }
    if (cached && cached.id === saved.id && validProgress(cached.progress)) current = cached;
    const response = await privateRequest('/api/profile', { signal: AbortSignal.timeout(4500) });
    if (response.status === 401) {
      if (current) notify('expired');
      else { token = ''; localStorage.removeItem(SESSION); }
      return;
    }
    if (!response.ok) throw new Error('Unavailable');
    const remote: Profile = await response.json();
    if (!current?.dirty || JSON.stringify(current.progress) === JSON.stringify(remote.progress)) {
      current = remote;
      cache();
    } else await flushProfile();
  } catch {
    if (token) {
      if (!current) token = '';
      notify('offline');
    } else guest = '';
  }
}

export async function signIn(login: string, password: string, register: boolean): Promise<LoginError | void> {
  try {
    const response = await fetch(endpoint('/api/profile'), {
      method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(register ? { action: 'register', login, password, guest, progress: collectGuest() }
        : { action: 'login', login, password }),
    });
    const data = await response.json();
    if (!response.ok) return data.error ?? 'offline';
    const { profile, token: nextToken } = data;
    const key = CACHE + profile.id;
    const old = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!old?.dirty) localStorage.setItem(key, JSON.stringify(profile));
    localStorage.setItem(SESSION, JSON.stringify({ token: nextToken, id: profile.id }));
    if (register) localStorage.removeItem(GUEST);
    window.location.reload();
  } catch { return 'offline'; }
}

export async function signOut() {
  if (state !== 'expired') {
    if (!await flushProfile()) return false;
    try {
      if (!(await privateRequest('/api/profile', { method: 'DELETE' })).ok) return false;
    } catch { return false; }
  }
  localStorage.removeItem(SESSION);
  if (current && !current.dirty) localStorage.removeItem(CACHE + current.id);
  window.location.reload();
  return true;
}

export async function retryProfile() {
  if (current?.dirty) return flushProfile();
  // A clean offline cache may lag behind another machine. Refresh before resuming.
  return loadRemote();
}

export async function loadRemote() {
  try {
    const response = await privateRequest('/api/profile');
    if (!response.ok) return false;
    const remote: Profile = await response.json();
    localStorage.setItem(CACHE + remote.id, JSON.stringify(remote));
    window.location.reload();
    return true;
  } catch { return false; }
}
