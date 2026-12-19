import * as SecureStore from 'expo-secure-store';
import { allRecords, mergeRemote, Visit } from './store';

// Neon project "voyalis" (Managed Better Auth + Data API, RLS per user).
const AUTH = 'https://ep-falling-forest-bhxubb0y.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth';
const REST = 'https://ep-falling-forest-bhxubb0y.apirest.c-10.eu-central-1.aws.neon.tech/neondb/rest/v1';
const ORIGIN = 'https://voyalis.amn-conseil.fr'; // trusted domain declared on the Neon Auth branch

const K_TOKEN = 'voyalis.session';
const K_EMAIL = 'voyalis.email';

export class SyncError extends Error {}

const authHeaders = (token?: string | null): Record<string, string> => ({
  'Content-Type': 'application/json',
  Origin: ORIGIN,
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

async function readError(res: Response) {
  try {
    const j = await res.json();
    return j?.message || j?.error?.message || j?.code || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function signIn(email: string, password: string, create: boolean) {
  const res = await fetch(`${AUTH}/${create ? 'sign-up' : 'sign-in'}/email`, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(),
    body: JSON.stringify(create ? { email, password, name: email.split('@')[0] } : { email, password }),
  });
  if (!res.ok) {
    const msg = await readError(res);
    if (/invalid|incorrect|credential/i.test(msg)) throw new SyncError('E-mail ou mot de passe incorrect.');
    if (/exist/i.test(msg)) throw new SyncError('Ce compte existe déjà : utilise « Se connecter ».');
    throw new SyncError(msg);
  }
  const body = await res.json().catch(() => ({}));
  const token: string | undefined = body?.token ?? body?.session?.token;
  if (token) await SecureStore.setItemAsync(K_TOKEN, token);
  await SecureStore.setItemAsync(K_EMAIL, email);
  const jwt = await getJwt(); // fails early if the session can't produce a JWT
  // One-time: moves the cities kept for this account on the server into it.
  await fetch(`${REST}/rpc/claim_import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: '{}',
  }).catch(() => {});
}

export async function signOut() {
  const token = await SecureStore.getItemAsync(K_TOKEN);
  fetch(`${AUTH}/sign-out`, { method: 'POST', credentials: 'include', headers: authHeaders(token), body: '{}' }).catch(() => {});
  await SecureStore.deleteItemAsync(K_TOKEN);
  await SecureStore.deleteItemAsync(K_EMAIL);
  jwt = null;
}

export const currentEmail = () => SecureStore.getItemAsync(K_EMAIL);

let jwt: { value: string; exp: number } | null = null;

/** Short-lived (≈15 min) JWT for the Data API, from the long-lived session. */
async function getJwt(): Promise<string> {
  if (jwt && jwt.exp > Date.now() + 60_000) return jwt.value;
  const token = await SecureStore.getItemAsync(K_TOKEN);
  const res = await fetch(`${AUTH}/get-session`, { credentials: 'include', headers: authHeaders(token) });
  const value = res.headers.get('set-auth-jwt');
  if (!res.ok || !value) throw new SyncError('Session expirée : reconnecte-toi dans Compte.');
  let exp = Date.now() + 10 * 60_000;
  try {
    const p = JSON.parse(atob(value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (p.exp) exp = p.exp * 1000;
  } catch {}
  jwt = { value, exp };
  return value;
}

const COLS = 'city_id,name,cc,lat,lon,date,note,source,added_at,updated_at,deleted';

/** Pushes local changes, then pulls everything. Returns the number of cities on the server. */
export async function sync(): Promise<number> {
  if (!(await currentEmail())) throw new SyncError('Connecte-toi pour synchroniser.');
  const token = await getJwt();
  const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const dirty = allRecords().filter((v) => v.dirty);
  for (let i = 0; i < dirty.length; i += 200) {
    const chunk = dirty.slice(i, i + 200).map(({ dirty: _d, ...v }) => ({ ...v, deleted: !!v.deleted }));
    const res = await fetch(`${REST}/villes?on_conflict=user_id,city_id`, {
      method: 'POST',
      headers: { ...h, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) throw new SyncError(`Envoi refusé : ${await readError(res)}`);
  }

  const res = await fetch(`${REST}/villes?select=${COLS}&limit=10000`, { headers: h });
  if (!res.ok) throw new SyncError(`Lecture refusée : ${await readError(res)}`);
  const rows: Visit[] = await res.json();
  mergeRemote(rows, dirty.map((v) => v.city_id));
  return rows.filter((r) => !r.deleted).length;
}
