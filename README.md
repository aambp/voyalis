# Voyalis

Carte des villes visitées — appli iPhone (Expo SDK 58).

## Lancer sur l'iPhone (Expo Go)

```bash
cd voyalis
npm install
npx expo start
```

Scanne le QR code avec l'appareil photo de l'iPhone (Expo Go installé). Connecte-toi dans **Compte** : tes villes arrivent depuis la sauvegarde en ligne.

## Installer comme vraie appli (détection en arrière-plan)

Expo Go ne permet pas la position en arrière-plan. Pour l'avoir :

```bash
npx eas-cli@latest login
npx eas-cli@latest build -p ios --profile preview   # compte Apple Developer requis
```

ou, sans compte payant, depuis le Mac avec Xcode : `npx expo run:ios --device` (à réinstaller tous les 7 jours).

## Données

- Aucune donnée personnelle dans le code : les villes vivent sur le téléphone et dans Neon (RLS par utilisateur).
- Local d'abord : tout est gardé sur le téléphone (AsyncStorage), l'appli marche hors ligne.
- Sauvegarde en ligne : Neon, projet `voyalis` (mute-brook-24222027), table `public.villes`, RLS par utilisateur, accès par Data API + Managed Better Auth.
- Villes du monde : 135 000 communes ≥ 1 000 habitants (GeoNames via all-the-cities), embarquées dans `assets/data/cities.txt`.

## Fichiers

- `App.tsx` — carte, fiche ville, liste, import, compte
- `src/cities.ts` — base des villes, recherche, ville la plus proche
- `src/store.ts` — villes visitées (stockage local)
- `src/sync.ts` — connexion et synchronisation Neon
- `src/timeline.ts` — lecture de l'export Chronologie Google Maps
- `src/tracking.ts` — détection automatique (premier plan + tâche en arrière-plan)
