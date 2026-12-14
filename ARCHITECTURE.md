# Architecture de Bulabuledda

## Vue d’ensemble

Application web statique sans framework ni compilation obligatoire.

`index.html` charge les bibliothèques externes, `config.js`, les données botaniques,
`cartography.js`, puis `assets/js/script.js` comme module ES natif.

Les modules sont assemblés dans `script.js` avant l’installation des gestionnaires
d’événements. Les interactions entre domaines passent par ces modules assemblés et
ne doivent pas créer de dépendances circulaires.

## JavaScript

| Domaine | Fichier | Responsabilités principales |
| --- | --- | --- |
| Démarrage et état | `assets/js/script.js` | Construit les modules, installe les événements et restaure la session. Contient l’état partagé, notamment la session et les découvertes. |
| Navigation et dialogues | `assets/js/navigation.js` | `showView()`, `openDialog()`, `closeDialog()`, `bindMenu()` et `bindDialogClosing()`. Les boutons utilisent `data-view` et `data-home` dans `index.html`. |
| Authentification | `assets/js/auth.js` | `requestAuth()`, `submitAuth()`, `enterAccount()`, `clearAccountSession()` et `signOutFromAccount()`. |
| Profil | `assets/js/profile.js` | `updateAccountButtons()`, `openAccount()` et `renderAccountStats()`. Les statistiques utilisent l’herbier. |
| Scanner | `assets/js/scanner.js` | Caméra, capture, analyse, identification, position et sauvegarde : `openScanner()`, `startCamera()`, `captureAndAnalyze()`, `handlePhoto()`, `identifierPlante()`, `analyzePhoto()`, `saveEncounter()` et `openLocationPicker()`. `window.identifierPlante` reste disponible. |
| Herbier et fiches | `assets/js/inventory.js` | Affichage, détails, suppression, recherche guidée, démo, découvertes du compte et photos : `renderInventory()`, `openDiscovery()`, `deleteSelectedDiscovery()`, `openGuidedSearch()`, `loadDemo()`, `loadAccountDiscoveries()` et `refreshPhotos()`. Les données locales sont dans `data/plantes.js`. |
| Carte | `assets/js/cartography.js`, `navigation.js`, `inventory.js` | `createDiscoveryMap()` gère Leaflet, les marqueurs et MapLibre; `addTo()` gère le contour de repli. `renderMap()` affiche la carte et `mapPoints()` filtre les découvertes. |
| Rencontres | `assets/js/encounter.js`, `encounter3d.js`, `plant-audio.js` | `showResult()` ouvre le berger et ses sujets, `getPlantAudio()` résout les MP3 déclarés, `stopAudio()` libère le lecteur. Three.js est chargé à la demande. |
| Services | `assets/js/services.js`, `worker/index.js` | `createServices()` et `workerRequest()`. Le client de compte est créé une seule fois; `worker/index.js` contient le service distant. |
| DOM et icônes | `assets/js/ui.js` | Références DOM et icônes partagées. |

Configuration et données : `config.example.js` documente la configuration,
`config.js` contient la configuration locale, et `database/supabase-setup.sql`
contient la configuration de la base.

## CSS

| Domaine | Fichiers |
| --- | --- |
| Base et thème | `style.css`, `components.css`, `theme.css` |
| Accueil et navigation | `home.css`, `navigation.css`, `navigation-mobile.css` |
| Authentification et profil | `auth.css`, `profile.css` |
| Carte et herbier | `map-components.css`, `map.css`, `inventory.css` |
| Scanner et rencontres | `scanner.css`, `encounter.css` |
| Journal et responsive partagé | `journal.css` |

Conserver cet ordre de chargement dans `index.html` :

```text
style.css → encounter.css → components.css → map-components.css →
navigation-mobile.css → theme.css → home.css → navigation.css → inventory.css →
map.css → auth.css → profile.css → journal.css → scanner.css
```

## Scanner et rencontres

La caméra du scanner est ouverte par son bouton dédié. Après une identification
en direct, la rencontre reprend le même flux sous le berger 3D. Le cliché reste
disponible pour l’herbier et la miniature, tandis qu’un fond neutre signale
l’absence de flux. L’arrêt manuel et la sortie libèrent les pistes. WebXR démarre
sur action explicite, sur les appareils compatibles, après l’arrêt du flux vidéo.

Déposez les vrais MP3 dans `audio/<slug>/<sujet>.mp3`. Ajoutez les sujets livrés
à la liste `topics` de la plante dans `assets/js/plant-audio.js`. Pour une nouvelle
plante, ajoutez son nom scientifique exact du catalogue et un slug minuscule
stable avec des tirets. Le serveur statique doit répondre à HEAD avec un type
`audio/*`. Le lecteur annonce les sujets sans fichier et ne lance aucune lecture
automatiquement. Les six sujets sont histoire, legende, recette, usages,
precautions et habitat.

Le Worker conserve `/health` et `/identify`. Configurez `PLANTNET_API_KEY`,
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ALLOWED_ORIGINS` et le binding Cloudflare
Rate Limiting `IDENTIFY_RATE_LIMITER` (par exemple 10 requêtes par minute).
La clé de limitation est l’identifiant Supabase authentifié. La limite est
appliquée par emplacement Cloudflare et le Worker refuse l’identification si
le binding est absent.
