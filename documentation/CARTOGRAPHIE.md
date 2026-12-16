# Carte Bulabuledda

Le style est défini dans `ressources/js/cartographie.js` à partir de la palette du site.
Il ne reprend pas un thème de fond de carte existant. Les noms des communes utilisent
More Sugar dans des repères HTML. La vue d'ensemble possède un contour généralisé
et arrondi, des vagues et des symboles SVG originaux pour les forêts et montagnes.
Ces symboles évoquent Aïtone, l'Ospedale, Monte Cinto et Bavella ; ils ne représentent
pas des découvertes enregistrées. Les routes principales sont visibles dès la vue
d’ensemble sous le contour illustré. Le zoom fait apparaître le contour précis,
les petites routes, les sentiers et les bâtiments selon le niveau de détail disponible.

- **Fond vectoriel** : [OpenFreeMap](https://openfreemap.org/), données
  [OpenMapTiles](https://openmaptiles.org/) / [OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL.
  Service public gratuit sans clé, autorisant l'usage commercial. Les crédits restent affichés sur la carte.
- **Affichage** : [MapLibre GL JS 5.24.0](https://github.com/maplibre/maplibre-gl-js/tree/v5.24.0), BSD-3-Clause,
  et [maplibre-gl-leaflet 0.1.3](https://github.com/maplibre/maplibre-gl-leaflet), ISC.
  Chargés à la demande depuis unpkg uniquement à l'ouverture de la carte.
- **Contour local** : `donnees/contour-corse.geojson`, IGN Admin Express COG 2018, converti et simplifié par
  [france-geojson](https://github.com/gregoiredavid/france-geojson/blob/master/regions/corse/region-corse.geojson),
  Licence Ouverte 2.0. Téléchargé le 15 octobre 2026, fichier source inchangé.
  La géométrie d'ensemble est simplifiée puis arrondie à l'affichage uniquement.
  Ce contour sert aussi de repli si le rendu vectoriel n'est pas disponible.
- **Communes** : source et licence dans `donnees/communes-corse.js`, API Découpage administratif, Licence Ouverte 2.0.
