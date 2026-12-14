/* Carte originale Bulabuledda. Données et licences : data/CARTOGRAPHIE.md. */
(function () {
  'use strict';
  let libraries;
  const maps = new WeakMap();
  const majorNames = ['Ajaccio', 'Bastia', 'Calvi', 'Corte', 'Bonifacio', 'Porto-Vecchio', 'Propriano', 'Sartène', 'Saint-Florent', "L'Île-Rousse"];
  const color = name => getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim();

  function loadScript(url) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url; script.onload = resolve; script.onerror = () => { script.remove(); reject(new Error('Chargement de la carte impossible')); };
      document.head.append(script);
    });
  }
  function loadLibraries() {
    if (!libraries) libraries = (async () => {
      if (!window.maplibregl) {
        const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.css'; document.head.append(css);
        await loadScript('https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.js');
      }
      if (!L.maplibreGL) await loadScript('https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.3/leaflet-maplibre-gl.js');
    })().catch(error => { libraries = null; throw error; });
    return libraries;
  }

  function softenContour(contour) {
    function softenRing(ring) {
      let points = L.LineUtil.simplify(ring.map(([x, y]) => L.point(x, y)), .0035).map(point => [point.x, point.y]);
      if (points.length < 5) return ring;
      points.pop();
      // Deux passages de Chaikin : un trait souple à l'échelle de l'île.
      for (let pass = 0; pass < 2; pass++) {
        const rounded = [];
        points.forEach((a, index) => {
          const b = points[(index + 1) % points.length];
          rounded.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
        });
        points = rounded;
      }
      return [...points, points[0]];
    }
    const geometry = contour.geometry;
    return { ...contour, geometry: { ...geometry, coordinates: geometry.type === 'MultiPolygon' ? geometry.coordinates.map(polygon => polygon.map(softenRing)) : geometry.coordinates.map(softenRing) } };
  }

  function createStyle(contour) {
    const cream = color('cream'), olive = color('olive'), forest = color('forest'), sea = color('ciel'), earth = color('terre'), sand = color('sable');
    const layer = (id, type, sourceLayer, paint, extra = {}) => ({ id, type, source: 'nature', 'source-layer': sourceLayer, paint, ...extra });
    const roadWidth = (low, high) => ['interpolate', ['linear'], ['zoom'], 7, low, 16, high];
    const style = {
      version: 8, name: 'Bulabuledda · Corse au naturel', transition: { duration: 0, delay: 0 },
      sources: { nature: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
      layers: [
        { id: 'papier', type: 'background', paint: { 'background-color': cream } },
        layer('maquis', 'fill', 'landcover', { 'fill-color': olive, 'fill-opacity': .22 }, { filter: ['in', 'class', 'grass', 'scrub', 'wood'] }),
        layer('forets', 'fill', 'landcover', { 'fill-color': olive, 'fill-opacity': .32 }, { filter: ['==', 'class', 'wood'] }),
        layer('rochers', 'fill', 'landcover', { 'fill-color': sand, 'fill-opacity': .3 }, { filter: ['in', 'class', 'rock', 'bare_rock', 'sand'] }),
        layer('parcs', 'fill', 'park', { 'fill-color': olive, 'fill-opacity': .12 }),
        layer('mer', 'fill', 'water', { 'fill-color': sea }),
        layer('rivieres', 'line', 'waterway', { 'line-color': sea, 'line-width': roadWidth(.3, 2) }, { minzoom: 9 }),
        layer('villages', 'fill', 'landuse', { 'fill-color': sand, 'fill-opacity': .16 }, { minzoom: 10, filter: ['==', 'class', 'residential'] }),
        layer('batiments', 'fill', 'building', { 'fill-color': sand, 'fill-opacity': .5 }, { minzoom: 14 }),
        layer('routes-bord', 'line', 'transportation', { 'line-color': cream, 'line-width': roadWidth(1.5, 8), 'line-opacity': .9 }, { filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'], layout: { 'line-cap': 'round', 'line-join': 'round' } }),
        layer('routes', 'line', 'transportation', { 'line-color': earth, 'line-width': roadWidth(.55, 3), 'line-opacity': .5 }, { filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'], layout: { 'line-cap': 'round', 'line-join': 'round' } }),
        layer('petites-routes', 'line', 'transportation', { 'line-color': cream, 'line-width': roadWidth(.3, 3) }, { minzoom: 10, filter: ['in', 'class', 'tertiary', 'minor', 'service'] }),
        layer('sentiers', 'line', 'transportation', { 'line-color': earth, 'line-width': 1, 'line-opacity': .65, 'line-dasharray': [2, 3] }, { minzoom: 12, filter: ['in', 'class', 'path', 'track'] }),
        layer('rails', 'line', 'transportation', { 'line-color': forest, 'line-opacity': .35, 'line-width': 1, 'line-dasharray': [2, 4] }, { minzoom: 10, filter: ['==', 'class', 'rail'] })
      ]
    };
    if (contour) {
      // On conserve le dessin réel de la Corse et de ses îlots, sans les terres voisines.
      const polygons = contour.geometry.type === 'MultiPolygon' ? contour.geometry.coordinates : [contour.geometry.coordinates];
      style.sources.island = { type: 'geojson', data: { type: 'FeatureCollection', features: [
        { ...contour, properties: { overview: false } },
        { ...softenContour(contour), properties: { overview: true } }
      ] } };
      style.sources.sea = { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ...polygons.map(polygon => polygon[0])] } } };
      style.layers.push(
        { id: 'autour-de-la-corse', type: 'fill', source: 'sea', paint: { 'fill-color': sea } },
        { id: 'cote-corse', type: 'line', source: 'island', filter: ['==', 'overview', false], paint: { 'line-color': olive, 'line-width': .8, 'line-opacity': .65 } }
      );
      // La vue d'ensemble se lit comme une illustration. Les détails réels
      // (routes, bâtiments, sentiers) prennent le relais quand on zoome.
      style.layers.forEach(item => { if (item.type !== 'background') item.minzoom = Math.max(9, item.minzoom || 0); });
      style.layers[0].paint['background-color'] = sea;
      style.layers.splice(1, 0,
        { id: 'halo-ile', type: 'line', source: 'island', filter: ['==', 'overview', true], maxzoom: 9, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': cream, 'line-width': 13, 'line-opacity': .4 } },
        { id: 'ile-illustree', type: 'fill', source: 'island', filter: ['==', 'overview', true], maxzoom: 9, paint: { 'fill-color': cream } },
        { id: 'contour-dessine', type: 'line', source: 'island', filter: ['==', 'overview', true], maxzoom: 9, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': forest, 'line-width': 2.7 } },
        { id: 'terre-detail', type: 'fill', source: 'island', filter: ['==', 'overview', false], minzoom: 9, paint: { 'fill-color': cream } }
      );
    }
    return style;
  }

  function addIllustrations(map) {
    const pane = map.createPane('botanical-drawings'); pane.style.zIndex = '420'; pane.style.pointerEvents = 'none';
    const drawings = L.layerGroup();
    const tree = '<svg viewBox="0 0 44 50" aria-hidden="true">' +
      '<path class="carto-trunk" d="M23 42V23m0 9-8-7m8 3 7-8"/>' +
      '<path class="carto-canopy" d="M22 5C29 1 35 7 34 13c10 3 9 14 2 17-2 8-11 9-16 5-9 5-17-3-14-10-7-7-1-15 6-15 0-5 6-9 10-5Z"/>' +
      '<path class="carto-trunk" d="M23 43V24m0 8-6-5m6 2 5-5"/>' +
      '</svg>';
    const mountain = '<svg viewBox="0 0 60 48" aria-hidden="true">' +
      '<path class="carto-mountain-back" d="M20 39 36 13Q40 7 44 14l13 25Q59 43 53 43H23Q17 43 20 39Z"/>' +
      '<path class="carto-mountain-front" d="M4 37 22 7Q26 1 30 8l18 30Q51 43 44 43H9Q1 43 4 37Z"/>' +
      '<path class="carto-snow" d="m17 17 6 4 5-5 6 5"/>' +
      '</svg>';
    const wave = '<svg viewBox="0 0 56 27" aria-hidden="true"><path class="carto-wave" d="M3 8q5 7 11 0 5 7 11 0 5 7 11 0 5 7 11 0M12 19q5 7 11 0 5 7 11 0 5 7 11 0"/></svg>';
    function pin(lat, lng, art, kind, size) {
      const element = document.createElement('span'); element.innerHTML = art; element.setAttribute('aria-hidden', 'true');
      L.marker([lat, lng], { icon: L.divIcon({ className: 'carto-drawing carto-' + kind, html: element, iconSize: size, iconAnchor: [size[0] / 2, size[1] / 2] }), pane: 'botanical-drawings', interactive: false, keyboard: false }).addTo(drawings);
    }
    // Repères illustrés : forêts d'Aïtone et de l'Ospedale, Monte Cinto et Bavella.
    pin(42.26, 8.88, tree, 'tree', [30, 36]); pin(41.66, 9.2, tree, 'tree', [30, 36]);
    pin(42.38, 8.95, mountain, 'mountain', [40, 34]); pin(41.8, 9.22, mountain, 'mountain', [40, 34]);
    [
      [42.84, 8.84, 34], [42.63, 8.54, 38], [42.47, 8.45, 28],
      [42.13, 8.49, 26], [41.94, 8.52, 28], [41.7, 8.62, 26], [41.48, 8.78, 35],
      [42.96, 9.55, 30], [42.76, 9.59, 38], [42.5, 9.64, 34], [42.28, 9.61, 25],
      [42.06, 9.58, 25], [41.83, 9.56, 38], [41.56, 9.5, 32], [41.38, 9.4, 33]
    ].forEach(([lat, lng, width]) => pin(lat, lng, wave, 'waves', [width, Math.round(width / 2)]));
    function update() { if (map.getZoom() < 10) drawings.addTo(map); else drawings.remove(); }
    map.on('zoomend', update); update();
  }

  function addLabels(map) {
    const pane = map.createPane('botanical-labels'); pane.style.zIndex = '450'; pane.style.pointerEvents = 'none';
    const labels = L.layerGroup().addTo(map);
    const towns = [...(window.COMMUNES_CORSE || [])].sort((a, b) => {
      const rank = town => { const index = majorNames.indexOf(town.nom); return index < 0 ? 99 : index; };
      return rank(a) - rank(b);
    });
    function update() {
      labels.clearLayers();
      const zoom = map.getZoom(), bounds = map.getBounds(), occupied = [], max = zoom < 8 ? 7 : zoom < 10 ? 10 : 40;
      for (const town of towns) {
        if (!bounds.contains([town.lat, town.lng])) continue;
        if (zoom < 9 && !majorNames.includes(town.nom)) continue;
        const point = map.latLngToContainerPoint([town.lat, town.lng]);
        const width = Math.max(75, town.nom.length * 8 + 24);
        if (point.x < 15 || point.x > map.getSize().x - 15 || point.y < 75 || point.y > map.getSize().y - 40) continue;
        if (point.x + width > map.getSize().x - 8) continue;
        if (occupied.some(other => Math.abs(other.x - point.x) < (other.width + width) / 2 && Math.abs(other.y - point.y) < 37)) continue;
        occupied.push({ x: point.x, y: point.y, width });
        const label = document.createElement('span'); label.textContent = town.nom;
        label.style.setProperty('--label-tilt', (majorNames.indexOf(town.nom) % 3 - 1) * 2 + 'deg');
        const dot = document.createElement('span'); dot.className = 'carto-town-dot'; label.prepend(dot);
        L.marker([town.lat, town.lng], { icon: L.divIcon({ className: 'carto-town-label', html: label, iconSize: [width, 24], iconAnchor: [0, 12] }), pane: 'botanical-labels', interactive: false, keyboard: false }).addTo(labels);
        if (occupied.length >= max) break;
      }
    }
    map.on('moveend resize', update); update();
  }

  async function addTo(map) {
    if (maps.has(map)) return;
    maps.set(map, true); addIllustrations(map); addLabels(map);
    // Le contour local donne immédiatement une vraie carte, même sans WebGL.
    const fallback = L.layerGroup().addTo(map);
    let vectorReady = false;
    const contour = fetch('data/corse-contour.geojson').then(response => { if (!response.ok) throw new Error('Contour indisponible'); return response.json(); }).then(geometry => {
      const illustration = softenContour(geometry);
      const outline = L.geoJSON(illustration, { interactive: false, style: { color: color('forest'), weight: 2.7, lineJoin: 'round', fillColor: color('cream'), fillOpacity: 1 } }).addTo(fallback);
      map.on('zoomend', () => { if (!vectorReady) outline.clearLayers().addData(map.getZoom() < 10 ? illustration : geometry); });
      if (vectorReady) fallback.remove();
      return geometry;
    }).catch(() => null);
    let layer;
    try {
      await loadLibraries();
      const geometry = await contour;
      layer = L.maplibreGL({ style: createStyle(geometry), interactive: false, attributionControl: false, padding: .1 }).addTo(map);
      const vectorMap = layer.getMaplibreMap();
      vectorMap.on('idle', () => {
        const overview = vectorMap.getZoom() < 9 && vectorMap.isSourceLoaded('island');
        if (!overview && !vectorMap.isSourceLoaded('nature')) return;
        if (!vectorReady && !vectorMap.queryRenderedFeatures({ layers: ['ile-illustree', 'mer', 'maquis', 'routes'] }).length) return;
        vectorReady = true; fallback.remove();
      });
      await contour;
    } catch (error) {
      if (layer) {
        try { map.removeLayer(layer); } catch (_) {}
      }
    }
  }
  const discoveryMarkerColors = ['#E98B3A', '#A966E8', '#5FADE0', '#69C979'];

  function getDiscoveryMarkerColor(index) {
    return discoveryMarkerColors[index % discoveryMarkerColors.length];
  }
  function createDiscoveryMap({ view, message, getPoints, formatDate, formatLocation, createIcon, renderIcons, openDiscovery }) {
    const mapWheelZoom = window.matchMedia('(any-hover: hover) and (any-pointer: fine)');
    let map = null;
    let markers = null;

    function fitDiscoveriesOnMap(points) {
      const mobile = window.matchMedia('(max-width: 1023px)').matches;
      const bounds = L.latLngBounds([[41.33, 8.53], [43.04, 9.57]]);
      points.forEach(row => bounds.extend([Number(row.position.lat), Number(row.position.lng)]));
      map.setMaxBounds(null);
      map.setMinZoom(6);
      map.fitBounds(bounds, { paddingTopLeft: [28, mobile ? 72 : 96], paddingBottomRight: [28, mobile ? 108 : 32], animate: false });
      map.setMinZoom(map.getZoom());
      map.setMaxBounds(map.getBounds());
      map.dragging.disable();
    }
    function render() {
      message.textContent = '';
      if (!map) {
        const animateMap = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        map = L.map('map', {
          scrollWheelZoom: mapWheelZoom.matches, zoomControl: false, attributionControl: false, minZoom: 6, maxZoom: 18, zoomSnap: .25, maxBoundsViscosity: 1,
          fadeAnimation: animateMap, zoomAnimation: animateMap, markerZoomAnimation: animateMap
        }).setView([42.16, 9.08], 8);
        map.on('zoomend', () => {
          if (map.getZoom() > map.getMinZoom()) map.dragging.enable();
          else map.dragging.disable();
        });
        map.on('resize', () => {
          if (!view.hidden) fitDiscoveriesOnMap(getPoints());
        });
        mapWheelZoom.addEventListener('change', ({ matches }) => {
          if (matches) map.scrollWheelZoom.enable();
          else map.scrollWheelZoom.disable();
        });
        addTo(map);
        markers = L.featureGroup().addTo(map);
      }
      const points = getPoints();
      const mobile = window.matchMedia('(max-width: 1023px)').matches;
      markers.clearLayers();
      points.forEach((row, index) => {
        const popup = document.createElement('div');
        if (row.photoUrl) { const image = document.createElement('img'); image.className = 'popup-photo'; image.src = row.photoUrl; image.alt = ''; popup.append(image); }
        const name = document.createElement('div'); name.className = 'popup-title'; name.textContent = row.plant.common_name;
        const date = document.createElement('div'); date.className = 'popup-meta'; date.textContent = formatDate(row.date);
        const location = document.createElement('div'); location.className = 'popup-meta popup-location'; location.append(createIcon('map-pin'), document.createTextNode(formatLocation(row.position))); renderIcons(location);
        popup.append(name, date, location);
        const open = document.createElement('button'); open.type = 'button'; open.className = 'map-popup-open'; open.textContent = 'Voir cette découverte';
        open.addEventListener('click', () => openDiscovery(row.id)); popup.append(open);
        const flower = `<span class="map-marker-flower" aria-hidden="true" style="--discovery-petal-color: ${getDiscoveryMarkerColor(index)}"></span>`;
        const number = `<span class="map-marker-number">${index + 1}</span>`;
        const icon = L.divIcon({ className: 'map-plant-marker', html: flower + number, iconSize: [46, 46], iconAnchor: [23, 23], popupAnchor: [0, -22] });
        L.marker([Number(row.position.lat), Number(row.position.lng)], {
          icon, title: row.plant.common_name, riseOnHover: true
        }).bindPopup(popup, {
          className: 'map-plant-popup', maxWidth: 250,
          autoPanPaddingTopLeft: [12, mobile ? 64 : 86], autoPanPaddingBottomRight: [12, mobile ? 100 : 12]
        }).addTo(markers);
      });
      if (!view.hidden) {
        map.invalidateSize({ pan: false });
        fitDiscoveriesOnMap(points);
      }
    }

    return {
      get initialized() { return Boolean(map); },
      render
    };
  }

  window.BulabuleddaMap = { addTo, createDiscoveryMap };
})();
