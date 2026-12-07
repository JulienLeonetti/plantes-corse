# Architecture de Bulabuledda

Application statique sans framework. index.html charge les bibliothèques classiques, config.js, les données botaniques et cartography.js. Il lance ensuite assets/js/script.js comme module ES natif. Aucun outil de compilation n’est requis.

## JavaScript

| Domaine | Fichiers et points d’entrée |
| --- | --- |
| Démarrage | script.js construit les modules, installe les événements et restaure la session dans init(). Il possède une seule instance de l’état partagé, notamment la session et les découvertes. |
| Navigation et dialogues | navigation.js : showView(), openDialog(), closeDialog(), bindMenu() et bindDialogClosing(). Les boutons data-view et data-home sont déclarés dans index.html. |
| Authentification | auth.js : requestAuth(), submitAuth(), enterAccount(), clearAccountSession() et signOutFromAccount(). La session restaurée ou reçue par événement est transmise par init(). |
| Profil | profile.js : updateAccountButtons(), openAccount() et renderAccountStats(). Les statistiques sont rafraîchies avec l’herbier. |
| Scanner | scanner.js : openScanner(), startCamera(), captureAndAnalyze(), handlePhoto(), identifierPlante(), analyzePhoto() et saveEncounter(). La reconnaissance reste disponible sous window.identifierPlante. |
| Herbier et fiches | inventory.js : renderInventory(), openDiscovery(), deleteSelectedDiscovery(), openGuidedSearch(), loadDemo(), loadAccountDiscoveries() et refreshPhotos(). Les données botaniques locales sont dans data/plantes.js. |
| Carte | navigation.js : renderMap(). cartography.js : createDiscoveryMap() pour Leaflet et les marqueurs, addTo() pour MapLibre et le contour de repli. inventory.js filtre les découvertes via mapPoints(). Le choix de position est dans scanner.js, openLocationPicker(). |
| Rencontre et conversation | encounter.js : showResult(), startEncounter3D(), askQuestion() et toggleMicrophone(). encounter3d.js charge le rendu Three.js à la demande. |
| Services et DOM | services.js : createServices(), checkServices() et workerRequest(). Le client de compte est créé une seule fois. worker/index.js contient le service distant et config.example.js décrit les entrées de configuration. ui.js fournit les références DOM et les icônes partagées. |

Les modules sont construits avant l’installation des gestionnaires. Les interactions entre domaines passent par les modules assemblés dans script.js, avec des imports ES sans cycle.

## Feuilles de style

- Commun et historique : style.css, components.css, theme.css. La charte et les polices sont dans theme.css.
- Navigation et accueil : navigation.css (en-tête), navigation-mobile.css (barre inférieure), home.css (accueil et menu burger).
- Authentification et compte : auth.css, profile.css.
- Carte et herbier : map-components.css, map.css, inventory.css (herbier et catalogue).
- Scanner et rencontre : scanner.css, encounter.css.
- Surcharges responsive partagées : journal.css. Des règles transversales subsistent dans les feuilles communes.

Ordre après Leaflet : style.css → encounter.css → components.css → map-components.css → navigation-mobile.css → theme.css → home.css → navigation.css → inventory.css → map.css → auth.css → profile.css → journal.css → scanner.css. Conserver cet ordre pour préserver la cascade.
