import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView,
  SectionList, StyleSheet, Switch, Text, TextInput, useColorScheme, View,
} from 'react-native';
import MapView, { Marker, Polygon, Region } from 'react-native-maps';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import shapes from './assets/data/countries-shapes.json';
import { City, citiesInRegion, citiesReady, countryName, getCity, loadCities, nearestCity, searchCities } from './src/cities';
import { addVisits, getVisit, isVisited, loadStore, removeVisit, restoreVisit, updateVisit, useVisits, Visit } from './src/store';
import { currentEmail, signIn, signOut, sync, SyncError } from './src/sync';
import { Found, parseTimeline } from './src/timeline';
import { autoEnabled, currentPosition, disableAuto, enableAuto, processPositions } from './src/tracking';

const COUNTRIES_TOTAL = 195;
const WORLD: Region = { latitude: 35, longitude: 5, latitudeDelta: 60, longitudeDelta: 60 };

function usePalette() {
  const dark = useColorScheme() === 'dark';
  return dark
    ? { bg: '#11161D', card: '#1A212B', ink: '#EEF1F5', muted: '#8E99A8', line: 'rgba(255,255,255,0.10)', accent: '#FF7A45', accentInk: '#FFFFFF', fill: 'rgba(255,122,69,0.20)', stroke: 'rgba(255,122,69,0.55)', dot: 'rgba(230,236,242,0.75)', brand: '#1F3A5F', dark }
    : { bg: '#F2F4F7', card: '#FFFFFF', ink: '#14202E', muted: '#5D6B7C', line: 'rgba(20,32,46,0.10)', accent: '#E5622A', accentInk: '#FFFFFF', fill: 'rgba(229,98,42,0.16)', stroke: 'rgba(229,98,42,0.55)', dot: 'rgba(31,58,95,0.55)', brand: '#1F3A5F', dark };
}
type Pal = ReturnType<typeof usePalette>;

export const flag = (cc: string) =>
  cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '';

const fmtMonth = (d: string) =>
  d ? new Date(d + '-01T12:00:00').toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' }) : '';

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const map = useRef<MapView>(null);
  const visits = useVisits();
  const [ready, setReady] = useState(false);
  const [region, setRegion] = useState<Region>(WORLD);
  const [selected, setSelected] = useState<City | Visit | null>(null);
  const [sheet, setSheet] = useState<null | 'list' | 'account' | 'import'>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const say = useCallback((msg: string, undo?: () => void) => {
    setToast({ msg, undo });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);

  // Boot: saved cities first (instant), then the town list.
  useEffect(() => {
    (async () => {
      await loadStore();
      await loadCities();
      setReady(true);
      if (await autoEnabled()) checkHere(false);
      if (await currentEmail()) sync().catch(() => {});
    })();
    const sub = AppState.addEventListener('change', async (s) => {
      if (s !== 'active' || !citiesReady()) return;
      if (await autoEnabled()) checkHere(false);
      if (await currentEmail()) sync().catch(() => {});
    });
    return () => sub.remove();
  }, []);

  const checkHere = useCallback(async (fly: boolean) => {
    const here = await currentPosition().catch(() => null);
    const added = await processPositions(here ?? undefined);
    if (added.length) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      say(added.length === 1 ? `Nouvelle ville : ${added[0]}` : `${added.length} nouvelles villes ajoutées`);
    }
    if (fly && here) map.current?.animateToRegion({ latitude: here.lat, longitude: here.lon, latitudeDelta: 0.4, longitudeDelta: 0.4 }, 700);
    return here;
  }, [say]);

  const flyTo = (lat: number, lon: number, delta = 0.35) =>
    map.current?.animateToRegion({ latitude: lat, longitude: lon, latitudeDelta: delta, longitudeDelta: delta }, 800);

  const add = (c: City) => {
    addVisits([{ city_id: c.id, name: c.name, cc: c.cc, lat: c.lat, lon: c.lon, date: '', note: '', source: 'manuel' }]);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    say(`Ajoutée : ${c.name}`, () => { removeVisit(c.id); setSelected(null); });
  };

  // What the map shows for the current region.
  const towns = useMemo(() => (ready ? citiesInRegion(region, region.latitudeDelta > 30 ? 90 : 200) : []), [ready, region]);
  const visitedIds = useMemo(() => new Set(visits.map((v) => v.city_id)), [visits]);
  const shownVisits = useMemo(() => {
    const h = region.latitudeDelta * 0.6, w = region.longitudeDelta * 0.6;
    return visits.filter((v) => Math.abs(v.lat - region.latitude) < h && Math.abs(v.lon - region.longitude) < w);
  }, [visits, region]);
  const countries = useMemo(() => [...new Set(visits.map((v) => v.cc))], [visits]);
  const polygons = useMemo(() => {
    const out: { key: string; coords: { latitude: number; longitude: number }[] }[] = [];
    for (const cc of countries) {
      const rings = (shapes as Record<string, number[][]>)[cc] ?? [];
      rings.forEach((flat, i) => {
        const coords = [];
        for (let k = 0; k < flat.length; k += 2) coords.push({ latitude: flat[k], longitude: flat[k + 1] });
        out.push({ key: cc + i, coords });
      });
    }
    return out;
  }, [countries]);

  const onMapPress = (lat: number, lon: number) => {
    if (!ready) return;
    const radius = Math.max(1.5, Math.min(60, region.latitudeDelta * 111 / 12));
    const c = nearestCity(lat, lon, radius);
    setSelected(c ? getVisit(c.id) ?? c : null);
  };

  const sel = selected ? getVisit('city_id' in selected ? selected.city_id : selected.id) ?? selected : null;

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <StatusBar style={p.dark ? 'light' : 'dark'} />
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        initialRegion={WORLD}
        onRegionChangeComplete={setRegion}
        onPress={(e) => onMapPress(e.nativeEvent.coordinate.latitude, e.nativeEvent.coordinate.longitude)}
        showsUserLocation
        showsPointsOfInterests={false}
        rotateEnabled={false}
        pitchEnabled={false}
        mapType="mutedStandard"
        showsCompass={false}
      >
        {polygons.map((g) => (
          <Polygon key={g.key} coordinates={g.coords} fillColor={p.fill} strokeColor={p.stroke} strokeWidth={1} tappable={false} />
        ))}
        {region.latitudeDelta < 25 && towns.filter((c) => !visitedIds.has(c.id)).map((c) => (
          <Marker key={c.id} coordinate={{ latitude: c.lat, longitude: c.lon }} tracksViewChanges={false}
            onPress={(e) => { e.stopPropagation(); setSelected(c); }} anchor={{ x: 0.5, y: 0.5 }}>
            <View style={[s.dot, { backgroundColor: p.dot, borderColor: p.card, width: c.cap ? 9 : 7, height: c.cap ? 9 : 7 }]} />
          </Marker>
        ))}
        {shownVisits.map((v) => (
          <Marker key={'v' + v.city_id} coordinate={{ latitude: v.lat, longitude: v.lon }} tracksViewChanges={false}
            onPress={(e) => { e.stopPropagation(); setSelected(v); }} anchor={{ x: 0.5, y: 0.5 }}>
            <View style={s.pinWrap}>
              <View style={[s.pin, { backgroundColor: p.accent }]} />
              {region.latitudeDelta < 2.5 && (
                <Text numberOfLines={1} style={[s.pinLabel, { color: p.ink, backgroundColor: p.card }]}>{v.name}</Text>
              )}
            </View>
          </Marker>
        ))}
      </MapView>

      {/* Header */}
      <BlurView intensity={70} tint={p.dark ? 'systemThickMaterialDark' : 'systemThickMaterialLight'} style={[s.header, { top: insets.top + 8, borderColor: p.line }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={[s.logo, { backgroundColor: p.brand }]}>
            <Ionicons name="earth" size={22} color="#fff" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[s.brand, { color: p.ink }]}>Voyalis</Text>
            <Text style={{ color: p.muted, fontSize: 13 }}>
              <Text style={{ color: p.ink, fontWeight: '700' }}>{visits.length}</Text> villes · <Text style={{ color: p.ink, fontWeight: '700' }}>{countries.length}</Text> pays
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[s.pct, { color: p.accent }]}>{Math.round((countries.length / COUNTRIES_TOTAL) * 100)} %</Text>
            <Text style={[s.statL, { color: p.muted }]}>du monde</Text>
          </View>
        </View>
        <View style={[s.track, { backgroundColor: p.line }]}>
          <View style={[s.trackFill, { backgroundColor: p.accent, width: `${Math.max(2, Math.round((countries.length / COUNTRIES_TOTAL) * 100))}%` }]} />
        </View>
      </BlurView>
      {!ready && (
        <View style={[s.loading, { top: insets.top + 90, backgroundColor: p.card }]}>
          <ActivityIndicator color={p.accent} />
          <Text style={{ color: p.muted }}>Chargement des villes…</Text>
        </View>
      )}

      {/* Selected city */}
      {sel && (
        <CityCard
          key={'city_id' in sel ? sel.city_id : sel.id}
          item={sel} p={p} bottom={insets.bottom + 92}
          onAdd={(c) => add(c)}
          onRemove={(v) => { removeVisit(v.city_id); setSelected(null); say(`Retirée : ${v.name}`, () => restoreVisit(v)); }}
          onClose={() => setSelected(null)}
        />
      )}

      {toast && (
        <View style={[s.toast, { top: insets.top + 92, backgroundColor: p.ink }]}>
          <Text style={{ color: p.bg, flex: 1 }}>{toast.msg}</Text>
          {toast.undo && (
            <Pressable onPress={() => { toast.undo?.(); setToast(null); }} hitSlop={10}>
              <Text style={{ color: p.bg, fontWeight: '700' }}>Annuler</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Locate */}
      {!sel && <Pressable onPress={() => checkHere(true).then((h) => { if (!h) setSheet('account'); })}
        style={({ pressed }) => [s.fab, { bottom: insets.bottom + 96, backgroundColor: p.accent, opacity: pressed ? 0.8 : 1 }]}>
        <Ionicons name="navigate" size={22} color={p.accentInk} />
      </Pressable>}

      {/* Bottom bar */}
      <BlurView intensity={70} tint={p.dark ? 'systemThickMaterialDark' : 'systemThickMaterialLight'} style={[s.bar, { bottom: insets.bottom + 12, borderColor: p.line }]}>
        <BarBtn icon="earth-outline" label="Carte" p={p} active onPress={() => { setSelected(null); map.current?.animateToRegion(WORLD, 800); }} />
        <BarBtn icon="list-outline" label="Mes villes" p={p} onPress={() => setSheet('list')} />
        <BarBtn icon="cloud-download-outline" label="Importer" p={p} onPress={() => setSheet('import')} />
        <BarBtn icon="person-circle-outline" label="Compte" p={p} onPress={() => setSheet('account')} />
      </BlurView>

      <Sheet visible={sheet === 'list'} title="Mes villes" p={p} onClose={() => setSheet(null)}>
        <ListSheet p={p} visits={visits} onPick={(lat, lon, item) => { setSheet(null); setSelected(item); flyTo(lat, lon); }} />
      </Sheet>
      <Sheet visible={sheet === 'import'} title="Importer depuis Google Maps" p={p} onClose={() => setSheet(null)}>
        <ImportSheet p={p} ready={ready} onDone={(n) => { setSheet(null); if (n) { say(`${n} villes ajoutées depuis Google Maps`); map.current?.animateToRegion(WORLD, 800); } }} />
      </Sheet>
      <Sheet visible={sheet === 'account'} title="Compte et détection" p={p} onClose={() => setSheet(null)}>
        <AccountSheet p={p} />
      </Sheet>
    </View>
  );
}

function Stat({ n, label, p, suffix = '' }: { n: number; label: string; p: Pal; suffix?: string }) {
  return (
    <View>
      <Text style={[s.statN, { color: p.ink }]}>{n}{suffix}</Text>
      <Text style={[s.statL, { color: p.muted }]}>{label}</Text>
    </View>
  );
}

function BarBtn({ icon, label, onPress, p, active }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; p: Pal; active?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.barBtn, pressed && { opacity: 0.5 }]}>
      <Ionicons name={icon} size={24} color={active ? p.accent : p.ink} />
      <Text style={{ color: active ? p.accent : p.muted, fontSize: 11, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

function Btn({ label, onPress, p, kind = 'plain', disabled, wide }: { label: string; onPress: () => void; p: Pal; kind?: 'primary' | 'plain' | 'danger' | 'ghost'; disabled?: boolean; wide?: boolean }) {
  const bg = kind === 'primary' ? p.accent : kind === 'ghost' ? 'transparent' : p.bg;
  const fg = kind === 'primary' ? p.accentInk : kind === 'danger' ? p.accent : kind === 'ghost' ? p.muted : p.ink;
  return (
    <Pressable disabled={disabled} onPress={onPress} style={({ pressed }) => [s.btn, wide && { flex: 1, alignItems: 'center' }, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}>
      <Text style={{ color: fg, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

function CityCard({ item, p, bottom, onAdd, onRemove, onClose }: {
  item: City | Visit; p: Pal; bottom: number; onAdd: (c: City) => void; onRemove: (v: Visit) => void; onClose: () => void;
}) {
  const visit = 'city_id' in item ? item : undefined;
  const [date, setDate] = useState(visit?.date ?? '');
  const [note, setNote] = useState(visit?.note ?? '');
  const dateOk = date === '' || /^\d{4}-(0[1-9]|1[0-2])$/.test(date);
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'position' : undefined} style={[s.card, { bottom, backgroundColor: p.card, borderColor: p.line }]}>
      <View style={[s.handle, { backgroundColor: p.line }]} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <Text style={{ fontSize: 34 }}>{flag(item.cc)}</Text>
        <View style={{ flex: 1 }}>
          <Text style={[s.cardTitle, { color: p.ink }]} numberOfLines={1}>{item.name}</Text>
          <Text style={{ color: p.muted }}>{countryName(item.cc)}</Text>
        </View>
        <Pressable onPress={onClose} hitSlop={12} style={[s.close, { backgroundColor: p.bg }]}>
          <Ionicons name="close" size={18} color={p.muted} />
        </Pressable>
      </View>
      {visit && (
        <View style={[s.chip, { backgroundColor: p.fill }]}>
          <Ionicons name={visit.source === 'auto' ? 'navigate' : visit.source === 'google-maps' ? 'logo-google' : 'hand-left'} size={12} color={p.accent} />
          <Text style={{ color: p.accent, fontSize: 12, fontWeight: '600' }}>
            {visit.source === 'auto' ? 'Détectée automatiquement' : visit.source === 'google-maps' ? 'Importée de Google Maps' : 'Ajoutée à la main'}
          </Text>
        </View>
      )}
      {visit ? (
        <>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ width: 110 }}>
              <Text style={[s.label, { color: p.muted }]}>MOIS</Text>
              <TextInput value={date} onChangeText={setDate} placeholder="2025-06" placeholderTextColor={p.muted}
                onEndEditing={() => dateOk && date !== visit.date && updateVisit(visit.city_id, { date })}
                keyboardType="numbers-and-punctuation" maxLength={7}
                style={[s.input, { color: p.ink, borderColor: dateOk ? p.line : p.accent, backgroundColor: p.bg }]} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.label, { color: p.muted }]}>SOUVENIR</Text>
              <TextInput value={note} onChangeText={setNote} placeholder="Un lieu, un plat…" placeholderTextColor={p.muted}
                onEndEditing={() => note !== visit.note && updateVisit(visit.city_id, { note })}
                style={[s.input, { color: p.ink, borderColor: p.line, backgroundColor: p.bg }]} />
            </View>
          </View>
          <View style={s.row}>
            <Btn label="Retirer de ma carte" kind="danger" p={p} onPress={() => onRemove(visit)} />
          </View>
        </>
      ) : (
        <View style={s.row}>
          <Btn label="J'y suis allé" kind="primary" p={p} onPress={() => onAdd(item as City)} wide />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function Sheet({ visible, title, p, onClose, children }: { visible: boolean; title: string; p: Pal; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView edges={['bottom']} style={{ flex: 1, backgroundColor: p.bg }}>
        <View style={[s.sheetHead, { borderColor: p.line }]}>
          <Text style={[s.sheetTitle, { color: p.ink }]}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={12}><Text style={{ color: p.accent, fontWeight: '600', fontSize: 16 }}>OK</Text></Pressable>
        </View>
        {children}
      </SafeAreaView>
    </Modal>
  );
}

function ListSheet({ p, visits, onPick }: { p: Pal; visits: Visit[]; onPick: (lat: number, lon: number, item: City | Visit) => void }) {
  const [q, setQ] = useState('');
  const hits = useMemo(() => searchCities(q), [q]);
  const sections = useMemo(() => {
    const g: Record<string, Visit[]> = {};
    for (const v of visits) (g[v.cc] ??= []).push(v);
    return Object.entries(g)
      .sort((a, b) => b[1].length - a[1].length || countryName(a[0]).localeCompare(countryName(b[0]), 'fr'))
      .map(([cc, data]) => ({ title: `${flag(cc)}  ${countryName(cc)}`, data: data.sort((a, b) => a.name.localeCompare(b.name, 'fr')) }));
  }, [visits]);
  return (
    <View style={{ flex: 1 }}>
      <TextInput value={q} onChangeText={setQ} placeholder="Chercher une ville du monde…" placeholderTextColor={p.muted}
        autoCorrect={false} clearButtonMode="while-editing"
        style={[s.input, s.search, { color: p.ink, borderColor: p.line, backgroundColor: p.card }]} />
      {q.trim().length >= 2 ? (
        <ScrollView keyboardShouldPersistTaps="handled">
          {hits.map((c) => (
            <Pressable key={c.id} onPress={() => onPick(c.lat, c.lon, getVisit(c.id) ?? c)} style={[s.item, { borderColor: p.line }]}>
              <Text style={{ color: p.ink, fontSize: 16 }}>{c.name}{isVisited(c.id) ? '  ✓' : ''}</Text>
              <Text style={{ color: p.muted }}>{countryName(c.cc)}</Text>
            </Pressable>
          ))}
          {!hits.length && <Text style={[s.empty, { color: p.muted }]}>Aucune ville trouvée.</Text>}
        </ScrollView>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(v) => v.city_id}
          stickySectionHeadersEnabled
          renderSectionHeader={({ section }) => (
            <View style={[s.secHead, { backgroundColor: p.bg }]}>
              <Text style={{ color: p.ink, fontWeight: '700', fontSize: 15 }}>{section.title}</Text>
              <Text style={[s.label, { color: p.muted }]}>{section.data.length}</Text>
            </View>
          )}
          renderItem={({ item }) => (
            <Pressable onPress={() => onPick(item.lat, item.lon, item)} style={[s.item, { borderColor: p.line }]}>
              <Text style={{ color: p.ink, fontSize: 16 }}>{item.name}</Text>
              <Text style={{ color: p.muted, fontVariant: ['tabular-nums'] }}>{fmtMonth(item.date)}</Text>
            </Pressable>
          )}
          ListEmptyComponent={<Text style={[s.empty, { color: p.muted }]}>Aucune ville pour l’instant. Touche une ville sur la carte pour l’ajouter.</Text>}
        />
      )}
    </View>
  );
}

function ImportSheet({ p, ready, onDone }: { p: Pal; ready: boolean; onDone: (n: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const pick = async () => {
    setError('');
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'public.json', '*/*'], copyToCacheDirectory: true });
    if (r.canceled) return;
    setBusy(true);
    try {
      const text = await new File(r.assets[0].uri).text();
      const { found: f } = parseTimeline(text);
      if (!f.length) throw new Error('vide');
      setFound(f);
      setChecked(new Set(f.filter((x) => x.stops && !isVisited(x.city.id)).map((x) => x.city.id)));
    } catch {
      setError('Ce fichier ne ressemble pas à un export de la Chronologie Google Maps. Choisis le fichier .json exporté depuis Google Maps.');
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!found) return;
    const n = addVisits(found.filter((f) => checked.has(f.city.id)).map((f) => ({
      city_id: f.city.id, name: f.city.name, cc: f.city.cc, lat: f.city.lat, lon: f.city.lon,
      date: f.first ? new Date(f.first).toISOString().slice(0, 7) : '', note: '', source: 'google-maps',
    })));
    setFound(null);
    onDone(n);
  };

  if (!found)
    return (
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <Text style={{ color: p.ink, fontSize: 16, lineHeight: 23 }}>
          Dans Google Maps : ta photo de profil → Vos trajets (Chronologie) → ⋯ → Paramètres de localisation et de confidentialité → Exporter les données de la Chronologie. Enregistre le fichier dans Fichiers, puis choisis-le ici.
        </Text>
        <Btn label={busy ? 'Lecture…' : 'Choisir le fichier'} kind="primary" p={p} disabled={busy || !ready} onPress={pick} />
        {!ready && <Text style={{ color: p.muted }}>Chargement des villes, un instant…</Text>}
        {!!error && <Text style={{ color: p.accent }}>{error}</Text>}
      </ScrollView>
    );

  const n = checked.size;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: 16, gap: 10 }}>
        <Text style={{ color: p.muted }}>
          {found.length} villes trouvées. Les lieux où tu t’es arrêté sont cochés, les villes seulement traversées ne le sont pas.
        </Text>
        <View style={s.row}>
          <Btn label={`Ajouter ${n} ville${n > 1 ? 's' : ''}`} kind="primary" p={p} disabled={!n} onPress={confirm} />
          <Btn label="Tout cocher" p={p} onPress={() => setChecked(new Set(found.filter((f) => !isVisited(f.city.id)).map((f) => f.city.id)))} />
        </View>
      </View>
      <ScrollView>
        {found.map((f) => {
          const done = isVisited(f.city.id);
          const on = checked.has(f.city.id);
          return (
            <Pressable key={f.city.id} disabled={done}
              onPress={() => setChecked((c) => { const x = new Set(c); on ? x.delete(f.city.id) : x.add(f.city.id); return x; })}
              style={[s.item, { borderColor: p.line, opacity: done ? 0.45 : 1 }]}>
              <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', flex: 1 }}>
                <View style={[s.check, { borderColor: on ? p.accent : p.muted, backgroundColor: on ? p.accent : 'transparent' }]}>
                  {on && <Text style={{ color: p.accentInk, fontSize: 12, fontWeight: '800' }}>✓</Text>}
                </View>
                <Text style={{ color: p.ink, fontSize: 16, flexShrink: 1 }}>{f.city.name} · {countryName(f.city.cc)}</Text>
              </View>
              <Text style={{ color: p.muted }}>{done ? 'déjà ajoutée' : f.stops ? 'arrêt' : 'traversée'}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function AccountSheet({ p }: { p: Pal }) {
  const [email, setEmail] = useState('');
  const [pwd, setPwd] = useState('');
  const [me, setMe] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [auto, setAuto] = useState(false);
  const [autoMsg, setAutoMsg] = useState('');

  useEffect(() => { currentEmail().then(setMe); autoEnabled().then(setAuto); }, []);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg('');
    try { setMsg(await fn()); }
    catch (e) { setMsg(e instanceof SyncError ? e.message : 'Connexion impossible. Vérifie ton réseau et réessaie.'); }
    finally { setBusy(false); }
  };
  const login = (create: boolean) => run(async () => {
    await signIn(email.trim(), pwd, create);
    setMe(email.trim()); setPwd('');
    const n = await sync();
    return `Connecté. ${n} villes enregistrées en ligne.`;
  });

  const toggleAuto = async (on: boolean) => {
    if (!on) { await disableAuto(); setAuto(false); setAutoMsg(''); return; }
    const r = await enableAuto();
    setAuto(r !== 'denied');
    setAutoMsg(r === 'on' ? 'Les villes traversées sont ajoutées même quand l’appli est fermée.'
      : r === 'foreground-only' ? 'Activé à l’ouverture de l’appli. Pour la détection en arrière-plan, autorise « Toujours » dans Réglages → Voyalis → Position (non disponible dans Expo Go).'
      : 'Position refusée. Autorise-la dans Réglages → Voyalis → Position.');
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 22 }} keyboardShouldPersistTaps="handled">
      <View style={{ gap: 10 }}>
        <Text style={[s.label, { color: p.muted }]}>DÉTECTION AUTOMATIQUE</Text>
        <View style={[s.toggle, { backgroundColor: p.card, borderColor: p.line }]}>
          <Text style={{ color: p.ink, fontSize: 16, flex: 1 }}>Ajouter les villes où je passe</Text>
          <Switch value={auto} onValueChange={toggleAuto} trackColor={{ true: p.accent }} />
        </View>
        {!!autoMsg && <Text style={{ color: p.muted, lineHeight: 20 }}>{autoMsg}</Text>}
      </View>

      <View style={{ gap: 10 }}>
        <Text style={[s.label, { color: p.muted }]}>SAUVEGARDE EN LIGNE</Text>
        {me ? (
          <>
            <Text style={{ color: p.ink, fontSize: 16 }}>Connecté : {me}</Text>
            <View style={s.row}>
              <Btn label={busy ? 'Synchronisation…' : 'Synchroniser'} kind="primary" p={p} disabled={busy}
                onPress={() => run(async () => `${await sync()} villes enregistrées en ligne.`)} />
              <Btn label="Se déconnecter" kind="ghost" p={p} onPress={async () => { await signOut(); setMe(null); setMsg(''); }} />
            </View>
          </>
        ) : (
          <>
            <Text style={{ color: p.muted, lineHeight: 20 }}>
              Tes villes sont gardées sur ce téléphone. Connecte-toi pour les sauvegarder et les retrouver sur un autre appareil.
            </Text>
            <TextInput value={email} onChangeText={setEmail} placeholder="E-mail" placeholderTextColor={p.muted}
              autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username"
              style={[s.input, { color: p.ink, borderColor: p.line, backgroundColor: p.card }]} />
            <TextInput value={pwd} onChangeText={setPwd} placeholder="Mot de passe (8 caractères min.)" placeholderTextColor={p.muted}
              secureTextEntry textContentType="password"
              style={[s.input, { color: p.ink, borderColor: p.line, backgroundColor: p.card }]} />
            <View style={s.row}>
              <Btn label="Se connecter" kind="primary" p={p} disabled={busy || !email || pwd.length < 8} onPress={() => login(false)} />
              <Btn label="Créer mon compte" p={p} disabled={busy || !email || pwd.length < 8} onPress={() => login(true)} />
            </View>
          </>
        )}
        {busy && <ActivityIndicator color={p.accent} />}
        {!!msg && <Text style={{ color: p.ink }}>{msg}</Text>}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  header: { position: 'absolute', left: 12, right: 12, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12, overflow: 'hidden', gap: 10 },
  logo: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  brand: { fontSize: 19, fontWeight: '800', letterSpacing: -0.4 },
  pct: { fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  trackFill: { height: 4, borderRadius: 2 },
  stats: { flexDirection: 'row', gap: 16 },
  statN: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'], textAlign: 'right' },
  statL: { fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase', textAlign: 'right' },
  loading: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  dot: { borderRadius: 5, borderWidth: 1 },
  pinWrap: { alignItems: 'center' },
  pin: { width: 16, height: 16, borderRadius: 8, borderWidth: 3, borderColor: '#fff', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  pinLabel: { marginTop: 3, fontSize: 11, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden', maxWidth: 140 },
  fab: { position: 'absolute', right: 16, width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: 12 },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, marginBottom: 12 },
  card: { position: 'absolute', left: 12, right: 12, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, padding: 16, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  cardTitle: { fontSize: 24, fontWeight: '800', letterSpacing: -0.3 },
  label: { fontSize: 11, letterSpacing: 0.8, fontWeight: '600', marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  row: { flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  btn: { paddingHorizontal: 18, paddingVertical: 13, borderRadius: 14 },
  toast: { position: 'absolute', left: 24, right: 24, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', gap: 12, alignItems: 'center' },
  bar: { position: 'absolute', left: 12, right: 12, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 8, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 14, shadowOffset: { width: 0, height: 4 } },
  barBtn: { alignItems: 'center', gap: 3, paddingVertical: 4, paddingHorizontal: 8, minWidth: 64 },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 18, borderBottomWidth: StyleSheet.hairlineWidth },
  sheetTitle: { fontSize: 20, fontWeight: '800' },
  search: { margin: 16, marginBottom: 6 },
  secHead: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 14, paddingBottom: 2 },
  item: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, gap: 10 },
  empty: { padding: 24, textAlign: 'center', lineHeight: 21 },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  toggle: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
});
