import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export type Visit = {
  city_id: string;
  name: string;
  cc: string;
  lat: number;
  lon: number;
  date: string; // YYYY-MM or ''
  note: string;
  source: string; // manuel | google-maps | auto
  added_at: string;
  updated_at: string;
  deleted?: boolean; // kept until synced, so the deletion reaches the server
  dirty?: boolean; // changed since last sync
};

const KEY = 'voyalis.villes.v1';
let state: Record<string, Visit> = {};
let loaded = false;
const listeners = new Set<() => void>();
let snapshot: Visit[] = [];

function emit() {
  snapshot = Object.values(state).filter((v) => !v.deleted);
  listeners.forEach((l) => l());
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {});
  }, 300);
}

export async function loadStore() {
  if (loaded) return;
  const raw = await AsyncStorage.getItem(KEY);
  if (raw) state = JSON.parse(raw);
  loaded = true;
  emit();
}

export const useVisits = () =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => snapshot);

export const isVisited = (id: string) => !!state[id] && !state[id].deleted;
export const getVisit = (id: string) => (isVisited(id) ? state[id] : undefined);
export const allRecords = () => Object.values(state);

export function addVisits(list: Omit<Visit, 'added_at' | 'updated_at'>[]) {
  const now = new Date().toISOString();
  let n = 0;
  for (const v of list) {
    if (isVisited(v.city_id)) continue;
    state[v.city_id] = { ...v, added_at: now, updated_at: now, dirty: true };
    n++;
  }
  if (n) { persist(); emit(); }
  return n;
}

export function updateVisit(id: string, patch: Partial<Pick<Visit, 'date' | 'note'>>) {
  if (!state[id]) return;
  state[id] = { ...state[id], ...patch, updated_at: new Date().toISOString(), dirty: true };
  persist(); emit();
}

export function removeVisit(id: string) {
  if (!state[id]) return;
  state[id] = { ...state[id], deleted: true, updated_at: new Date().toISOString(), dirty: true };
  persist(); emit();
}

export function restoreVisit(v: Visit) {
  state[v.city_id] = { ...v, deleted: false, updated_at: new Date().toISOString(), dirty: true };
  persist(); emit();
}

/** Applies the server's rows: newest update wins. */
export function mergeRemote(rows: Visit[], pushedIds: string[]) {
  for (const id of pushedIds) {
    const v = state[id];
    if (!v) continue;
    if (v.deleted) delete state[id];
    else state[id] = { ...v, dirty: false };
  }
  for (const r of rows) {
    const local = state[r.city_id];
    if (local?.dirty && local.updated_at > r.updated_at) continue;
    if (r.deleted) delete state[r.city_id];
    else state[r.city_id] = { ...r, dirty: false, deleted: false };
  }
  persist(); emit();
}
