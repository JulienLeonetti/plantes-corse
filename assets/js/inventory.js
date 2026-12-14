import { createIcon, el, renderIcons } from './ui.js';

const discoveryAccents = ['#E98B3A', '#A966E8', '#5FADE0', '#69C979'];

function getDiscoveryAccent(index) {
  return discoveryAccents[index % discoveryAccents.length];
}

export function createInventory(app) {
  const { state } = app;
  const { authDialog, guidedDialog, guidedOptions, guidedToggle, views } = app.elements;
  const { bucket, db } = app.services;

  const demoKey = 'maquis.decouvertes.v1';

  let cleaningPhotos = false;

  let guidedPlants = [];

  let guidedRequest = 0;

  function localPlant(id) {
    const p = window.PLANTES[id];
    return { scientific_name: p.latin, common_name: p.nom, summary: p.resume, corsica_status: 'présente en Corse', questions: p.questions };
  }

  function loadDemo() {
    try {
      const rows = JSON.parse(localStorage.getItem(demoKey) || '[]');
      return Array.isArray(rows) ? rows.filter(row => row && window.PLANTES[row.plantId]).map(row => ({
        id: row.id, plantId: row.plantId, plant: localPlant(row.plantId), photoUrl: row.photo,
        date: row.date, position: row.position, score: null, demo: true
      })) : [];
    } catch (_) { return []; }
  }

  function saveDemo() {
    try {
      localStorage.setItem(demoKey, JSON.stringify(state.discoveries.map(row => ({
        id: row.id, plantId: row.plantId, photo: row.photoUrl, date: row.date, position: row.position
      })))); return true;
    } catch (_) { return false; }
  }

  async function loadAccountDiscoveries(uid) {
    const query = await db.from('discoveries').select('id,discovered_at,latitude,longitude,confidence,photo_path,plants(id,scientific_name,common_name,summary,corsica_status,facts)').eq('user_id', uid).order('discovered_at', { ascending: false });
    if (state.mode !== 'account' || !state.user || state.user.id !== uid) return;
    if (query.error) { el('inventory-subtitle').textContent = 'Chargement impossible : ' + query.error.message; return; }
    const rows = await Promise.all((query.data || []).map(async row => {
      const signed = await db.storage.from(bucket).createSignedUrl(row.photo_path, 3600);
      return { id: row.id, plant: row.plants || { common_name: 'Plante', scientific_name: '', summary: '' }, photoPath: row.photo_path,
        photoUrl: signed.error ? '' : signed.data.signedUrl, photoError: Boolean(signed.error),
        signedAt: signed.error ? 0 : Date.now(),
        date: row.discovered_at, position: row.latitude == null ? null : { lat: row.latitude, lng: row.longitude }, score: row.confidence };
    }));
    if (state.mode === 'account' && state.user && state.user.id === uid) { state.discoveries = rows; renderInventory(); if (!views.carte.hidden) app.navigation.renderMap(); }
  }

  async function refreshPhotos(viewName) {
    const uid = state.user && state.user.id;
    const stale = state.discoveries.filter(row => row.photoPath && (!row.signedAt || Date.now() - row.signedAt > 50 * 60 * 1000));
    if (!stale.length) return;
    await Promise.all(stale.map(async row => {
      const signed = await db.storage.from(bucket).createSignedUrl(row.photoPath, 3600);
      if (state.mode !== 'account' || !state.user || state.user.id !== uid) return;
      row.photoUrl = signed.error ? '' : signed.data.signedUrl;
      row.photoError = Boolean(signed.error);
      row.signedAt = signed.error ? 0 : Date.now();
    }));
    if (state.mode === 'account' && state.user && state.user.id === uid) {
      if (viewName === 'plantes' && !views.plantes.hidden) renderInventory();
      if (viewName === 'carte' && !views.carte.hidden) app.navigation.renderMap();
    }
  }

  function formatDate(value) { return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value)); }

  function formatLocation(position) {
    if (!position || !Number.isFinite(position.lat) || !Number.isFinite(position.lng) ||
        Math.abs(position.lat) > 90 || Math.abs(position.lng) > 180) return 'Lieu indisponible';
    const radians = value => value * Math.PI / 180;
    let nearest = null, shortest = Infinity;
    (window.COMMUNES_CORSE || []).forEach(commune => {
      // Distance à vol d'oiseau jusqu'à la mairie, repère du bourg ou du village.
      const a = Math.sin(radians(commune.lat - position.lat) / 2) ** 2 +
        Math.cos(radians(position.lat)) * Math.cos(radians(commune.lat)) *
        Math.sin(radians(commune.lng - position.lng) / 2) ** 2;
      const distance = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
      if (distance < shortest) { shortest = distance; nearest = commune; }
    });
    // Évite d'afficher une commune corse pour une découverte éloignée de l'île.
    if (!nearest || shortest > 50) return 'Ville ou village indisponible';
    return (/^[aeiouyàâäéèêëîïôöùûüœ]/i.test(nearest.nom) ? 'Près d’' : 'Près de ') + nearest.nom;
  }

  function setGuidedOptionsOpen(open) {
    guidedToggle.setAttribute('aria-expanded', String(open));
    guidedOptions.hidden = !open;
  }

  function showGuidedChoice(name, latin = '') {
    el('guided-selected-name').textContent = name;
    el('guided-selected-latin').textContent = latin;
  }

  async function openGuidedSearch(event) {
    if (state.activeDialog && state.activeDialog !== authDialog) app.navigation.closeDialog(state.activeDialog);
    state.guidedReturnFocus = event.currentTarget;
    const request = ++guidedRequest;
    const isCurrent = () => request === guidedRequest && state.activeDialog === guidedDialog;
    const start = el('start-guided');
    el('guided-error').textContent = '';
    start.disabled = true;
    guidedToggle.disabled = true;
    setGuidedOptionsOpen(false);
    guidedOptions.replaceChildren();
    showGuidedChoice('Chargement du catalogue…');
    app.navigation.openDialog(guidedDialog);
    try {
      let plants;
      if (state.mode === 'account' && state.user) {
        const uid = state.user.id;
        const result = await db.from('plants').select('*').order('common_name');
        if (result.error) throw result.error;
        if (state.user?.id !== uid) return;
        plants = result.data || [];
      } else {
        plants = Object.keys(window.PLANTES).map(id => ({ ...localPlant(id), demoId: id }));
      }
      if (!isCurrent()) return;
      if (!plants.length) throw new Error('Aucune plante disponible dans le catalogue.');
      const template = el('guided-option-template').content.firstElementChild;
      const options = document.createDocumentFragment();
      plants.forEach((plant, index) => {
        const option = template.cloneNode(true);
        option.querySelector('strong').textContent = plant.common_name;
        option.querySelector('.guided-latin').textContent = plant.scientific_name;
        const radio = option.querySelector('input');
        radio.value = index;
        radio.checked = index === 0;
        options.append(option);
      });
      guidedPlants = plants;
      guidedOptions.append(options);
      showGuidedChoice(plants[0].common_name, plants[0].scientific_name);
      guidedToggle.disabled = false;
      start.disabled = false;
    } catch (error) {
      if (!isCurrent()) return;
      showGuidedChoice('Aucune plante à sélectionner');
      el('guided-error').textContent = 'Catalogue indisponible : ' + error.message;
    }
  }

  function startGuidedSearch() {
    const selection = guidedOptions.querySelector('input:checked');
    if (!selection) return;
    const plant = guidedPlants[Number(selection.value)];
    app.navigation.closeDialog(guidedDialog); state.scanToken++; app.scanner.stopCamera(); state.photo = null;
    app.encounter.showResult({ id: 'guided-' + plant.scientific_name, plant, photoUrl: '', date: null, position: null, demo: state.mode !== 'account' }, 'Recherche guidée', { kind: 'guided' });
  }

  function orderedDiscoveries() {
    return [...state.discoveries].sort((a, b) => {
      const byDate = (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0);
      return byDate || String(b.id).localeCompare(String(a.id));
    });
  }

  async function openDiscovery(id, confirmDelete = false, trigger = document.activeElement) {
    const discoveries = orderedDiscoveries();
    const index = discoveries.findIndex(item => item.id === id);
    if (index < 0 || state.deletingDiscovery) return;
    const row = discoveries[index];
    const recencyIndex = discoveries.length - 1 - index;
    state.discoveryReturnFocus = trigger;
    state.selectedDiscovery = row;
    el('delete-confirmation').hidden = true; el('detail-retry-cleanup').hidden = true;
    el('discovery-delete').hidden = false; el('discovery-talk').disabled = false;
    el('discovery-title').textContent = row.plant.common_name;
    el('discovery-latest').hidden = recencyIndex !== 0;
    el('discovery-dialog').querySelector('.plant-card--large').style.setProperty('--discovery-accent', getDiscoveryAccent(recencyIndex));
    el('discovery-latin').textContent = row.plant.scientific_name;
    el('discovery-date').dateTime = row.date; el('discovery-date').textContent = formatDate(row.date);
    el('discovery-location').textContent = formatLocation(row.position);
    el('discovery-error').textContent = row.photoError ? 'Photo indisponible : reconnectez-vous et réessayez.' : '';
    const image = el('discovery-photo'); image.hidden = !row.photoUrl;
    if (row.photoUrl) image.src = row.photoUrl; else image.removeAttribute('src');
    image.alt = 'Votre photo de ' + row.plant.common_name;
    app.navigation.openDialog(el('discovery-dialog'));
    if (confirmDelete) requestDiscoveryDeletion();
    if (row.photoPath && state.mode === 'account' && (!row.signedAt || Date.now() - row.signedAt > 50 * 60 * 1000)) {
      const uid = state.user && state.user.id;
      const signed = await db.storage.from(bucket).createSignedUrl(row.photoPath, 3600);
      if (!state.user || state.user.id !== uid || state.selectedDiscovery !== row) return;
      if (signed.error) el('discovery-error').textContent = 'Photo indisponible : ' + signed.error.message;
      else {
        row.photoUrl = signed.data.signedUrl; row.signedAt = Date.now(); image.src = row.photoUrl; image.hidden = false;
        el('discovery-error').textContent = '';
      }
    }
  }

  function requestDiscoveryDeletion() {
    if (!state.selectedDiscovery || state.deletingDiscovery) return;
    el('delete-confirmation-text').textContent = 'Supprimer votre découverte de ' + state.selectedDiscovery.plant.common_name + ' du ' + formatDate(state.selectedDiscovery.date) + ' ?';
    el('delete-confirmation').hidden = false;
    el('cancel-delete').focus();
  }

  function talkToSavedDiscovery() {
    const row = state.selectedDiscovery;
    if (!row || !state.discoveries.includes(row)) return;
    app.navigation.closeDialog(el('discovery-dialog')); state.scanToken++; app.scanner.stopCamera(); state.photo = null;
    app.encounter.showResult(row, 'Observation enregistrée · Rencontre avec le berger.', { kind: 'saved' });
  }

  function pendingPhotos(uid) {
    try {
      const rows = JSON.parse(localStorage.getItem('maquis.photo-cleanup.' + uid) || '[]');
      return Array.isArray(rows) ? rows.filter(path => typeof path === 'string' && path.startsWith(uid + '/')) : [];
    } catch (_) { return []; }
  }

  function storePendingPhotos(uid, paths) {
    try { localStorage.setItem('maquis.photo-cleanup.' + uid, JSON.stringify([...new Set(paths)])); return true; }
    catch (_) { return false; }
  }

  function renderPhotoCleanup() {
    const paths = state.mode === 'account' && state.user ? pendingPhotos(state.user.id) : [];
    el('photo-cleanup').hidden = !paths.length;
    el('photo-cleanup-message').textContent = paths.length + ' photo(s) privée(s) restent à supprimer après une suppression partielle.';
  }

  async function retryPhotoCleanup() {
    if (cleaningPhotos || state.mode !== 'account' || !state.user) return;
    const uid = state.user.id, paths = pendingPhotos(uid); if (!paths.length) return;
    cleaningPhotos = true; el('retry-photo-cleanup').disabled = true; el('detail-retry-cleanup').disabled = true;
    try {
      const result = await db.storage.from(bucket).remove(paths);
      if (result.error) throw result.error;
      if (!storePendingPhotos(uid, pendingPhotos(uid).filter(path => !paths.includes(path)))) throw new Error('Photos supprimées, mais le suivi local n’a pas pu être actualisé.');
      if (state.user && state.user.id === uid) { renderPhotoCleanup(); el('detail-retry-cleanup').hidden = true; el('discovery-error').textContent = 'La suppression de la photo est terminée.'; }
    } catch (error) {
      if (state.user && state.user.id === uid) { el('photo-cleanup-message').textContent = 'Suppression des photos toujours incomplète : ' + error.message; el('discovery-error').textContent = error.message; }
    } finally { cleaningPhotos = false; el('retry-photo-cleanup').disabled = false; el('detail-retry-cleanup').disabled = false; }
  }

  async function deleteSelectedDiscovery() {
    const row = state.selectedDiscovery;
    if (!row || state.deletingDiscovery || el('delete-confirmation').hidden) return;
    const originalMode = state.mode, uid = state.user && state.user.id;
    state.deletingDiscovery = true; el('confirm-delete').disabled = true; el('cancel-delete').disabled = true; el('discovery-talk').disabled = true;
    el('discovery-error').textContent = '';
    try {
      if (state.mode === 'demo') {
        const previous = state.discoveries; state.discoveries = state.discoveries.filter(item => item.id !== row.id);
        if (!saveDemo()) { state.discoveries = previous; throw new Error('La suppression n’a pas pu être enregistrée sur cet appareil.'); }
      } else {
        if (!uid || !db || !row.photoPath || !row.photoPath.startsWith(uid + '/')) throw new Error('La propriété de cette photo n’a pas pu être vérifiée.');
        const result = await db.from('discoveries').delete().eq('user_id', uid).eq('id', row.id).select('id');
        if (result.error) throw result.error;
        if (!result.data || !result.data.some(item => item.id === row.id)) throw new Error('Observation non supprimée : session expirée ou accès refusé.');
        if (state.mode === originalMode && state.user && state.user.id === uid) state.discoveries = state.discoveries.filter(item => item.id !== row.id);
        const queued = storePendingPhotos(uid, [...pendingPhotos(uid), row.photoPath]);
        let removed;
        try { removed = await db.storage.from(bucket).remove([row.photoPath]); }
        catch (error) { removed = { error }; }
        if (removed.error) {
          if (state.mode === originalMode && state.user && state.user.id === uid) {
            state.selectedDiscovery = null; renderInventory(); if (state.discoveryMap?.initialized) app.navigation.renderMap();
            el('delete-confirmation').hidden = true; el('discovery-delete').hidden = true;
            el('detail-retry-cleanup').hidden = !queued;
            el('discovery-error').textContent = 'Observation supprimée, mais sa photo privée reste stockée : ' + removed.error.message + (queued ? ' Vous pouvez réessayer.' : ' Le suivi local est indisponible. Chemin de la photo à supprimer : ' + row.photoPath);
          }
          return;
        }
        if (queued) storePendingPhotos(uid, pendingPhotos(uid).filter(path => path !== row.photoPath));
      }
      if (state.mode === originalMode && (originalMode === 'demo' || (state.user && state.user.id === uid))) {
        state.selectedDiscovery = null; renderInventory(); if (state.discoveryMap?.initialized) app.navigation.renderMap();
        state.deletingDiscovery = false; app.navigation.closeDialog(el('discovery-dialog'));
      }
    } catch (error) { el('discovery-error').textContent = error.message || 'Suppression impossible.'; }
    finally { state.deletingDiscovery = false; el('confirm-delete').disabled = false; el('cancel-delete').disabled = false; el('discovery-talk').disabled = !state.selectedDiscovery; }
  }

  function countSpecies(discoveries) {
    const normalizeName = name => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const species = discoveries.map(row => ({
      id: row.plant.id || row.plantId,
      scientificName: normalizeName(row.plant.scientific_name),
      commonName: normalizeName(row.plant.common_name)
    }));
    const namesById = new Map(species.filter(plant => plant.id && plant.scientificName)
      .map(plant => [plant.id, plant.scientificName]));
    return new Set(species.map(plant =>
      plant.scientificName || namesById.get(plant.id) || (plant.id ? 'id:' + plant.id : plant.commonName)
    ).filter(Boolean)).size;
  }

  function renderInventory() {
    app.profile.renderAccountStats();
    const list = el('inventory-list'); list.replaceChildren();
    const discoveries = orderedDiscoveries();
    list.dataset.count = discoveries.length;
    el('inventory-empty').hidden = discoveries.length > 0;
    const count = document.createElement('span'); count.className = 'inventory-count-value'; count.textContent = discoveries.length;
    const countLabel = document.createElement('span'); countLabel.className = 'inventory-count-label'; countLabel.textContent = discoveries.length > 1 ? ' observations' : ' observation';
    el('inventory-count').replaceChildren(count, countLabel);
    const speciesCount = countSpecies(discoveries);
    el('inventory-species').textContent = speciesCount + (speciesCount > 1 ? ' espèces différentes' : ' espèce différente');
    renderPhotoCleanup();
    const cards = discoveries.map((row, index) => {
      const recencyIndex = discoveries.length - 1 - index;
      const card = document.createElement('article'); card.className = 'plant-card plant-card--small';
      card.style.setProperty('--discovery-accent', getDiscoveryAccent(recencyIndex));
      const content = document.createElement('div'); content.className = 'plant-card-content';
      const media = document.createElement('div'); media.className = 'plant-card-media';
      const image = document.createElement('img'); image.className = 'plant-card-photo';
      if (row.photoUrl) image.src = row.photoUrl;
      image.alt = row.photoUrl ? 'Votre photo de ' + row.plant.common_name : 'Photo indisponible';
      image.loading = recencyIndex === 0 ? 'eager' : 'lazy'; image.decoding = 'async';
      media.append(image);
      const body = document.createElement('div'); body.className = 'plant-card-body';
      if (recencyIndex === 0) {
        const stickers = document.createElement('div'); stickers.className = 'plant-card-stickers';
        const label = document.createElement('span'); label.className = 'latest-label'; label.textContent = 'Dernière découverte';
        stickers.append(label); media.append(stickers);
      }
      const title = document.createElement('h2'); title.textContent = row.plant.common_name;
      body.append(title);
      const actions = document.createElement('div'); actions.className = 'plant-card-actions';
      const openButton = document.createElement('button'); openButton.type = 'button'; openButton.className = 'plant-card-open';
      openButton.textContent = 'Voir la fiche';
      openButton.setAttribute('aria-label', 'Ouvrir la fiche de ' + row.plant.common_name + ', ' + formatDate(row.date));
      openButton.addEventListener('click', () => openDiscovery(row.id, false, openButton));
      const deleteButton = document.createElement('button'); deleteButton.type = 'button'; deleteButton.className = 'plant-card-delete';
      deleteButton.append(createIcon('trash-2'), document.createTextNode('Supprimer'));
      deleteButton.setAttribute('aria-label', 'Supprimer la découverte de ' + row.plant.common_name + ', ' + formatDate(row.date));
      deleteButton.addEventListener('click', () => openDiscovery(row.id, true, deleteButton));
      actions.append(openButton, deleteButton); body.append(actions); renderIcons(actions);
      content.append(media, body); card.append(content);
      return card;
    });
    list.append(...cards);
  }

  function mapPoints() {
    return orderedDiscoveries()
      .map((row, index, discoveries) => ({
        ...row, number: index + 1, accent: getDiscoveryAccent(discoveries.length - 1 - index)
      }))
      .filter(row => row.position && row.position.lat != null && row.position.lng != null &&
        Number.isFinite(Number(row.position.lat)) && Number.isFinite(Number(row.position.lng)) &&
        Math.abs(Number(row.position.lat)) <= 90 && Math.abs(Number(row.position.lng)) <= 180);
  }

  function bindGuidedSearch() {
    document.querySelectorAll('[data-guided]').forEach(button => button.addEventListener('click', openGuidedSearch));
    guidedToggle.addEventListener('click', () => {
      const open = guidedOptions.hidden;
      setGuidedOptionsOpen(open);
      if (open) guidedOptions.querySelector('input:checked').focus();
    });
    guidedOptions.addEventListener('change', event => {
      const plant = guidedPlants[Number(event.target.value)];
      showGuidedChoice(plant.common_name, plant.scientific_name);
    });
    guidedOptions.addEventListener('click', event => {
      if (!event.target.matches('input') || !event.detail) return;
      setGuidedOptionsOpen(false);
      guidedToggle.focus();
    });
    guidedDialog.addEventListener('keydown', event => {
      if (guidedOptions.hidden || (event.key !== 'Escape' && !(event.key === 'Enter' && guidedOptions.contains(event.target)))) return;
      event.preventDefault();
      event.stopPropagation();
      setGuidedOptionsOpen(false);
      guidedToggle.focus();
    });
    el('start-guided').addEventListener('click', startGuidedSearch);
    el('guided-scan').addEventListener('click', app.scanner.openScanner);
  }

  function bindDiscoveries() {
    el('discovery-talk').addEventListener('click', talkToSavedDiscovery);
    el('discovery-delete').addEventListener('click', requestDiscoveryDeletion);
    el('cancel-delete').addEventListener('click', () => { el('delete-confirmation').hidden = true; el('discovery-delete').focus(); });
    el('confirm-delete').addEventListener('click', deleteSelectedDiscovery);
    el('retry-photo-cleanup').addEventListener('click', retryPhotoCleanup);
    el('detail-retry-cleanup').addEventListener('click', retryPhotoCleanup);
  }

  return {
    localPlant, loadDemo, saveDemo, loadAccountDiscoveries, refreshPhotos, formatDate, formatLocation,
    openDiscovery, renderInventory, mapPoints, bindGuidedSearch, bindDiscoveries
  };
}
