import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { nearestCity } from './cities';
import { addVisits, isVisited } from './store';

/**
 * Automatic detection. In the background the task only queues raw positions
 * (the city list is too big to load there); the app turns them into towns when it opens.
 */
export const TASK = 'voyalis-positions';
const QUEUE = 'voyalis.positions.queue';
export const AUTO_KEY = 'voyalis.auto';

type P = { lat: number; lon: number; t: number };

async function enqueue(points: P[]) {
  const raw = await AsyncStorage.getItem(QUEUE);
  const q: P[] = raw ? JSON.parse(raw) : [];
  q.push(...points);
  await AsyncStorage.setItem(QUEUE, JSON.stringify(q.slice(-3000)));
}

if (!TaskManager.isTaskDefined(TASK)) {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    await enqueue(data.locations.map((l) => ({ lat: l.coords.latitude, lon: l.coords.longitude, t: l.timestamp })));
  });
}

const month = (t: number) => new Date(t).toISOString().slice(0, 7);

/** Turns queued positions (and the current one) into new towns. Returns their names. */
export async function processPositions(extra?: P): Promise<string[]> {
  const raw = await AsyncStorage.getItem(QUEUE);
  const q: P[] = raw ? JSON.parse(raw) : [];
  if (extra) q.push(extra);
  if (!q.length) return [];
  await AsyncStorage.removeItem(QUEUE);
  const added: string[] = [];
  for (const p of q) {
    const c = nearestCity(p.lat, p.lon, 8);
    if (!c || isVisited(c.id)) continue;
    addVisits([{ city_id: c.id, name: c.name, cc: c.cc, lat: c.lat, lon: c.lon, date: month(p.t), note: '', source: 'auto' }]);
    added.push(c.name);
  }
  return added;
}

export async function currentPosition(): Promise<P | null> {
  const perm = await Location.getForegroundPermissionsAsync();
  if (!perm.granted) return null;
  const l = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 }) ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
  return l ? { lat: l.coords.latitude, lon: l.coords.longitude, t: l.timestamp } : null;
}

export type AutoResult = 'on' | 'foreground-only' | 'denied';

/** Turns detection on: foreground always, background when iOS allows it (not in Expo Go). */
export async function enableAuto(): Promise<AutoResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return 'denied';
  await AsyncStorage.setItem(AUTO_KEY, '1');
  try {
    const bg = await Location.requestBackgroundPermissionsAsync();
    if (!bg.granted) return 'foreground-only';
    if (!(await Location.hasStartedLocationUpdatesAsync(TASK))) {
      await Location.startLocationUpdatesAsync(TASK, {
        accuracy: Location.Accuracy.Low, // cell/Wi-Fi level: enough for a town, light on battery
        distanceInterval: 3000,
        deferredUpdatesDistance: 5000,
        deferredUpdatesInterval: 15 * 60_000,
        pausesUpdatesAutomatically: true,
        activityType: Location.ActivityType.Other,
        showsBackgroundLocationIndicator: false,
      });
    }
    return 'on';
  } catch {
    return 'foreground-only';
  }
}

export async function disableAuto() {
  await AsyncStorage.removeItem(AUTO_KEY);
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
  } catch {}
}

export const autoEnabled = async () => (await AsyncStorage.getItem(AUTO_KEY)) === '1';
