# Architecture de Bulabuledda

## Vue d’ensemble

Application web statique sans framework ni compilation obligatoire.

`index.html` charge les bibliothèques externes, `ressources/js/config.js`, les données botaniques,
`cartographie.js`, puis `ressources/js/principal.js` comme module ES natif.

Les modules sont assemblés dans `principal.js` avant l’installation des gestionnaires
d’événements. Les interactions entre domaines passent par ces modules assemblés et
ne doivent pas créer de dépendances circulaires.

## JavaScript

| Domaine | Fichier | Responsabilités principales |
| --- | --- | --- |
| Démarrage et état | `ressources/js/principal.js` | Construit les modules, installe les événements et restaure la session. Contient l’état partagé, notamment la session et les découvertes. |
| Navigation et dialogues | `ressources/js/navigation.js` | `showView()`, `openDialog()`, `closeDialog()`, `bindMenu()` et `bindDialogClosing()`. Les boutons utilisent `data-view` et `data-home` dans `index.html`. |
| Authentification | `ressources/js/authentification.js` | `requestAuth()`, `submitAuth()`, `enterAccount()`, `clearAccountSession()` et `signOutFromAccount()`. |
| Profil | `ressources/js/profil.js` | `updateAccountButtons()`, `openAccount()` et `renderAccountStats()`. Les statistiques utilisent l’herbier. |
| Scanner | `ressources/js/scanner.js` | Caméra, capture, analyse, identification, position et sauvegarde : `openScanner()`, `startCamera()`, `captureAndAnalyze()`, `handlePhoto()`, `identifierPlante()`, `analyzePhoto()`, `saveEncounter()` et `openLocationPicker()`. `window.identifierPlante` reste disponible. |
| Herbier et fiches | `ressources/js/herbier.js` | Affichage, détails, suppression, recherche guidée, démo, découvertes du compte et photos : `renderInventory()`, `openDiscovery()`, `deleteSelectedDiscovery()`, `openGuidedSearch()`, `loadDemo()`, `loadAccountDiscoveries()` et `refreshPhotos()`. Les données locales sont dans `donnees/plantes.js`. |
| Carte | `ressources/js/cartographie.js`, `navigation.js`, `herbier.js` | `createDiscoveryMap()` gère Leaflet, les marqueurs et MapLibre; `addTo()` gère le contour de repli. `renderMap()` affiche la carte et `mapPoints()` filtre les découvertes. |
| Rencontres | `ressources/js/rencontre.js`, `rencontre-3d.js`, `audio-plantes.js` | `showResult()` ouvre le berger et ses sujets, `getPlantAudio()` résout les MP3 déclarés, `stopAudio()` libère le lecteur. Three.js est chargé à la demande. |
| Services | `ressources/js/services.js`, `worker/index.js` | `createServices()` et `workerRequest()`. Le client de compte est créé une seule fois; `worker/index.js` contient le service distant. |
| DOM et icônes | `ressources/js/interface.js` | Références DOM et icônes partagées. |

`ressources/js/config.js` contient la configuration locale, et `base-de-donnees/installation-supabase.sql`
contient la configuration de la base.

## CSS

| Domaine | Fichiers |
| --- | --- |
| Base et thème | `base.css`, `composants.css`, `theme.css` |
| Accueil et navigation | `accueil.css`, `navigation.css`, `navigation-mobile.css` |
| Authentification et profil | `authentification.css`, `profil.css` |
| Carte et herbier | `composants-carte.css`, `carte.css`, `herbier.css` |
| Scanner et rencontres | `scanner.css`, `rencontre.css` |
| Journal et responsive partagé | `journal.css` |

Conserver cet ordre de chargement dans `index.html` :

```text
base.css → rencontre.css → composants.css → composants-carte.css →
navigation-mobile.css → theme.css → accueil.css → navigation.css → herbier.css →
carte.css → authentification.css → profil.css → journal.css → scanner.css
```

## Scanner et rencontres

La caméra du scanner est ouverte par son bouton dédié. Après une identification
en direct, la rencontre reprend le même flux sous le berger 3D. Le cliché reste
disponible pour l’herbier et la miniature, tandis qu’un fond neutre signale
l’absence de flux. L’arrêt manuel et la sortie libèrent les pistes. WebXR démarre
sur action explicite, sur les appareils compatibles, après l’arrêt du flux vidéo.

Déposez les vrais MP3 dans `audio/<slug>/<sujet>.mp3`. Ajoutez les sujets livrés
à la liste `topics` de la plante dans `ressources/js/audio-plantes.js`. Pour une nouvelle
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
