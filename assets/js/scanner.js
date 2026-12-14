import { el, setButtonContent } from './ui.js';

export function createScanner(app) {
  const { state } = app;
  const { captureDialog, resultDialog, scanDialog } = app.elements;
  const { bucket, db } = app.services;

  let cameraRequest = 0;

  let scanInProgress = false;

  let photoPreparationInProgress = false;

  let locationPickerMap = null;

  let locationPickerMarker = null;

  let pickedPosition = null;

  let locationTarget = null;

  function setCameraPending(pending) {
    const button = el('take-photo');
    button.disabled = pending;
    button.querySelector('span').textContent = pending ? 'Ouverture de la caméra…' : 'Ouvrir la caméra';
  }

  async function startCamera() {
    if (scanDialog.hidden || document.hidden || state.cameraStream || el('take-photo').disabled || scanInProgress || photoPreparationInProgress) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      scanError('La vidéo en direct est indisponible. Utilisez l’appareil photo ou importez une image.', { nativeCamera: true });
      return;
    }
    const token = ++cameraRequest;
    let live = null;
    setCameraPending(true);
    try {
      live = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (token !== cameraRequest || scanDialog.hidden || document.hidden) return;
      const track = live.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') throw new Error('Caméra indisponible.');
      state.cameraStream = live;
      const onInterrupted = () => {
        if (state.cameraStream !== live) return;
        stopCamera();
        if (!scanDialog.hidden && !scanInProgress && !photoPreparationInProgress) {
          scanError('La caméra a été interrompue. Ouvrez-la à nouveau ou importez une image.', { nativeCamera: true });
        }
      };
      track.addEventListener('ended', onInterrupted);
      track.addEventListener('mute', () => {
        if (state.cameraStream === live && !resultDialog.hidden) showEncounterCamera(false);
        else onInterrupted();
      });
      track.addEventListener('unmute', () => {
        if (state.cameraStream === live && !resultDialog.hidden) attachEncounterCamera();
      });
      const video = el('scanner-video');
      video.srcObject = live;
      await video.play();
      if (token !== cameraRequest || scanDialog.hidden || document.hidden || state.cameraStream !== live) return;
      state.photo = null;
      el('preview-area').hidden = true;
      el('photo-preview').removeAttribute('src');
      setLiveScanner(true);
      clearScanError();
      el('identify-live').focus({ preventScroll: true });
    } catch (error) {
      if (token !== cameraRequest || scanDialog.hidden || document.hidden) return;
      if (live && state.cameraStream === live) stopCamera();
      const message = error.name === 'NotAllowedError'
        ? 'Autorisez la caméra dans votre navigateur, ou importez une photo.'
        : 'La caméra est indisponible. Utilisez l’appareil photo ou importez une image.';
      scanError(message, { nativeCamera: true });
    } finally {
      if (live && state.cameraStream !== live) live.getTracks().forEach(track => track.stop());
      if (token === cameraRequest && !scanDialog.hidden) setCameraPending(false);
    }
  }

  function stopCamera() {
    cameraRequest++;
    if (state.cameraStream) state.cameraStream.getTracks().forEach(track => track.stop());
    state.cameraStream = null;
    detachScannerCamera();
    el('encounter-video').srcObject = null;
    showEncounterCamera(false);
  }

  function detachScannerCamera() {
    el('scanner-video').srcObject = null;
    setLiveScanner(false);
    setCameraPending(false);
  }

  function showEncounterCamera(live) {
    el('encounter-video').hidden = !live;
    el('encounter-camera-status').hidden = live;
    el('stop-encounter-camera').hidden = !state.cameraStream;
    el('encounter-ar').disabled = Boolean(state.cameraStream);
  }

  async function attachEncounterCamera() {
    const stream = state.cameraStream;
    showEncounterCamera(false);
    if (!stream) return;
    const tracks = stream.getVideoTracks().filter(track => track.readyState === 'live');
    if (!tracks.length) {
      stopCamera();
      return;
    }
    const video = el('encounter-video');
    if (video.srcObject !== stream) video.srcObject = stream;
    try {
      await video.play();
      if (state.cameraStream === stream && !resultDialog.hidden && tracks.some(track => !track.muted)) showEncounterCamera(true);
    } catch {
      if (state.cameraStream === stream) showEncounterCamera(false);
    }
  }

  function setLiveScanner(live) {
    captureDialog.classList.toggle('is-camera-live', live);
    el('scanner-live').hidden = !live;
    el('take-photo').hidden = live;
    el('identify-live').hidden = !live;
    el('stop-camera').hidden = !live;
  }

  function captureLivePhoto() {
    const video = el('scanner-video');
    if (!state.cameraStream || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !video.videoWidth || !video.videoHeight || Math.min(video.videoWidth, video.videoHeight) < 240) {
      return Promise.reject(new Error('Image vidéo incomplète. Attendez un instant et réessayez.'));
    }
    const ratio = Math.min(1, 1200 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * ratio);
    canvas.height = Math.round(video.videoHeight * ratio);
    const context = canvas.getContext('2d');
    if (!context) return Promise.reject(new Error('Capture impossible.'));
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    if (!hasUsablePixels(context, canvas.width, canvas.height)) return Promise.reject(new Error('Image trop sombre ou vide. Cadrez la plante et réessayez.'));
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
      if (blob) resolve({ blob, dataUrl: canvas.toDataURL('image/jpeg', 0.9), source: 'camera' });
      else reject(new Error('Capture impossible.'));
    }, 'image/jpeg', 0.9));
  }

  // Un échantillon presque entièrement noir indique souvent une trame non prête.
  function hasUsablePixels(context, width, height) {
    const sample = document.createElement('canvas'); sample.width = 24; sample.height = 24;
    const sampled = sample.getContext('2d');
    if (!sampled) return false;
    sampled.drawImage(context.canvas, 0, 0, width, height, 0, 0, 24, 24);
    const pixels = sampled.getImageData(0, 0, 24, 24).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 24) dark++;
    return dark < 550;
  }

  function openScanner() {
    if (!state.mode) { app.auth.requestAuth(openScanner); return; }
    if (state.activeDialog === scanDialog) return;
    state.scanToken++;
    if (state.activeDialog) app.navigation.closeDialog(state.activeDialog);
    state.scannerReturnFocus = document.activeElement;
    app.navigation.showView('scanner'); state.photo = null;
    el('photo-preview').removeAttribute('src'); el('preview-area').hidden = true;
    el('scan-progress').hidden = true;
    clearScanError();
    el('demo-choice').hidden = state.mode !== 'demo'; el('demo-plant').value = '';
    el('camera-input').value = ''; el('gallery-input').value = '';
    app.navigation.openDialog(scanDialog);
    app.encounter.loadEncounterModule().then(module => module.preloadBerger()).catch(() => {
      // La rencontre réessaiera le chargement si nécessaire.
    });
  }

  function isValidPhoto(file) {
    return file instanceof Blob && ['image/jpeg', 'image/png'].includes(file.type) &&
      file.size > 0 && file.size <= 10_000_000;
  }

  // Montre immédiatement le fichier, puis en conserve une copie JPEG légère du même cliché.
  function preparePhoto(file) {
    return new Promise((resolve, reject) => {
      if (!isValidPhoto(file)) { reject(new Error('Choisissez une photo JPEG ou PNG de 10 Mo maximum.')); return; }
      const url = URL.createObjectURL(file);
      el('photo-preview').src = url; el('preview-area').hidden = false;
      const image = new Image();
      image.onload = () => {
        if (Math.min(image.width, image.height) < 240) { URL.revokeObjectURL(url); reject(new Error('Photo trop petite ou incomplète. Choisissez une autre image.')); return; }
        const ratio = Math.min(1, 1200 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * ratio));
        canvas.height = Math.max(1, Math.round(image.height * ratio));
        const context = canvas.getContext('2d');
        if (!context) { URL.revokeObjectURL(url); reject(new Error('Photo illisible.')); return; }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        if (!hasUsablePixels(context, canvas.width, canvas.height)) { URL.revokeObjectURL(url); reject(new Error('Image trop sombre ou vide. Choisissez une autre photo.')); return; }
        canvas.toBlob(blob => {
          URL.revokeObjectURL(url);
          if (!blob) { reject(new Error('Compression de la photo impossible.')); return; }
          const reader = new FileReader();
          reader.onload = () => resolve({ blob, dataUrl: reader.result, source: 'upload' });
          reader.onerror = () => reject(new Error('Lecture de la photo impossible.'));
          reader.readAsDataURL(blob);
        }, 'image/jpeg', 0.9);
      };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible.')); };
      image.src = url;
    });
  }

  async function handlePhoto(event) {
    const file = event.target.files && event.target.files[0]; if (!file) return;
    if (scanInProgress || photoPreparationInProgress) return;
    event.target.value = '';
    photoPreparationInProgress = true; state.photo = null;
    const token = ++state.scanToken;
    stopCamera();
    clearScanError();
    try {
      const preparation = preparePhoto(file); // L'aperçu est posé avant le travail asynchrone.
      scanStatus('Préparation de la photo…');
      const ready = await preparation;
      if (token !== state.scanToken) return;
      state.photo = ready; el('photo-preview').src = ready.dataUrl;
      photoPreparationInProgress = false;
      await analyzePhoto(token);
    } catch (error) {
      if (token === state.scanToken) {
        el('preview-area').hidden = true;
        el('photo-preview').removeAttribute('src');
        scanError(error.message);
      }
    } finally { photoPreparationInProgress = false; }
  }

  function clearScanError() {
    el('scan-error').textContent = '';
    el('scan-error-card').hidden = true;
    el('retry-button').hidden = true;
    el('native-photo').hidden = true;
  }

  function scanError(message, { nativeCamera = false } = {}) {
    el('scan-progress').hidden = true;
    el('scan-error').textContent = message;
    el('scan-error-card').hidden = false;
    el('native-photo').hidden = !nativeCamera;
    const retry = el('retry-button');
    retry.hidden = nativeCamera || (!state.cameraStream && !state.photo);
    retry.textContent = state.cameraStream ? 'Reprendre la photo' : 'Relancer l’analyse';
  }

  function scanStatus(message) {
    clearScanError();
    el('scan-status').textContent = message;
    el('scan-progress').hidden = false;
  }

  function getPosition() {
    return new Promise(resolve => {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve(null),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  // Point de branchement Pl@ntNet. La clé reste dans les variables du Cloudflare Worker.
  async function identifierPlante(blob) {
    if (!isValidPhoto(blob)) throw new Error('Choisissez une photo JPEG ou PNG de 10 Mo maximum.');
    if (state.mode === 'demo') {
      const id = el('demo-plant').value;
      if (!id || !window.PLANTES[id]) throw new Error('En mode démo, choisissez une plante pour simuler la reconnaissance.');
      return { demo: true, recognized: true, plantId: id, scientificName: window.PLANTES[id].latin,
        commonName: window.PLANTES[id].nom, score: null, bestMatch: window.PLANTES[id].latin,
        results: [{ species: { scientificNameWithoutAuthor: window.PLANTES[id].latin }, score: null }] };
    }
    const form = new FormData(); form.append('image', blob, 'plante.jpg');
    return (await app.services.workerRequest('/identify', form, true)).json();
  }

  async function analyzePhoto(token) {
    if (!state.photo || scanInProgress) return;
    scanInProgress = true;
    token = token || ++state.scanToken;
    const originalMode = state.mode, uid = state.user && state.user.id;
    try {
      scanStatus('Analyse de la plante…');
      const found = await identifierPlante(state.photo.blob);
      if (token !== state.scanToken || state.mode !== originalMode || (state.mode === 'account' && (!state.user || state.user.id !== uid))) return;
      console.info('[Pl@ntNet] Résultat', { scientificName: found.scientificName || null, score: found.score ?? null,
        recognized: found.recognized, bestMatch: found.bestMatch || null });
      if (found.recognized === false || !Array.isArray(found.results) || !found.results.length) {
        console.info('[Pl@ntNet] Rejet : aucune plante détectée');
        throw new Error('La reconnaissance n’a renvoyé aucun résultat. Réessayez ou choisissez une autre photo.');
      }
      if (state.mode === 'demo') {
        if (state.photo.source !== 'upload') scanStatus('Recherche de votre position…');
        const position = state.photo.source === 'upload' ? null : await getPosition();
        if (token !== state.scanToken) return;
        const row = { id: crypto.randomUUID(), plantId: found.plantId, plant: app.inventory.localPlant(found.plantId),
          photoUrl: state.photo.dataUrl, date: new Date().toISOString(), position, score: null, demo: true };
        app.encounter.showResult(row, 'Vous pouvez ajouter cette découverte à votre herbier.');
        return;
      }
      const best = found.results[0];
      const score = Number(best && best.score);
      const scientificName = String(best && best.species && (best.species.scientificNameWithoutAuthor || best.species.scientificName) || '').trim();
      if (!scientificName || !Number.isFinite(score) || score < 0) {
        console.info('[Pl@ntNet] Rejet : résultat incomplet', { scientificName, score });
        throw new Error('Pl@ntNet a renvoyé un résultat incomplet. Réessayez avec une photo plus nette.');
      }
      // Calamintha nepeta est un synonyme botanique documenté de Clinopodium nepeta.
      // La fiche affichée et enregistrée vient toujours de la base Supabase.
      const catalogName = scientificName === 'Calamintha nepeta' ? 'Clinopodium nepeta' : scientificName;
      const match = await db.from('plants').select('*').eq('scientific_name', catalogName).maybeSingle();
      if (match.error) throw new Error('Catalogue corse indisponible : ' + match.error.message);
      console.info('[Catalogue corse] Correspondance', { scientificName, found: Boolean(match.data), name: match.data && match.data.common_name });
      if (!match.data) throw new Error('Pl@ntNet suggère « ' + scientificName + ' » (' + Math.round(score * 100) + ' %), mais cette espèce est absente de votre base. Aucune identification n’a été enregistrée.');
      if (score < 0.30) throw new Error('Pl@ntNet suggère « ' + scientificName + ' », présent dans votre base, mais avec seulement ' + Math.round(score * 100) + ' % de confiance. Une autre photo est nécessaire pour éviter une fausse identification.');
      if (state.photo.source !== 'upload') scanStatus('Recherche de votre position…');
      const position = state.photo.source === 'upload' ? null : await getPosition();
      if (token !== state.scanToken || state.mode !== 'account' || !state.user || state.user.id !== uid) return;
      const row = { id: crypto.randomUUID(), plant: match.data, photoUrl: state.photo.dataUrl,
        date: new Date().toISOString(), position, score, pending: true };
      app.encounter.showResult(row, 'Vous pouvez ajouter cette découverte à votre herbier.');
    } catch (error) { if (token === state.scanToken) scanError(error.message || 'Analyse impossible.'); }
    finally { scanInProgress = false; }
  }

  async function saveEncounter() {
    if (!state.current || state.saveInProgress || state.encounterKind !== 'new') return;
    state.saveInProgress = true;
    const button = el('save-encounter');
    button.disabled = true;
    el('exit-encounter').disabled = true;
    el('encounter-error').textContent = '';
    setButtonContent(button, 'Enregistrement…', 'loader-circle');
    button.querySelector('svg, i').classList.add('icon-spin');
    try {
      const finalPhoto = state.photo;
      if (!finalPhoto || !finalPhoto.blob) throw new Error('Photo indisponible.');
      const row = state.current;
      if (state.mode === 'demo') {
        row.photoUrl = finalPhoto.dataUrl;
        row.date = new Date().toISOString();
        state.discoveries.unshift(row);
        if (!app.inventory.saveDemo()) {
          state.discoveries.shift();
          throw new Error('Mémoire locale pleine. Libérez de la place avant d’enregistrer.');
        }
      } else {
        if (!db || !state.user) throw new Error('Votre session a expiré.');
        const uid = state.user.id;
        const path = uid + '/' + crypto.randomUUID() + '.jpg';
        const storage = db.storage.from(bucket);
        const uploaded = await storage.upload(path, finalPhoto.blob, { contentType: 'image/jpeg', upsert: false });
        if (uploaded.error) throw new Error('Envoi de la photo échoué : ' + uploaded.error.message);
        let inserted = false;
        try {
          if (state.mode !== 'account' || !state.user || state.user.id !== uid) throw new Error('Session interrompue.');
          const signed = await storage.createSignedUrl(path, 3600);
          if (signed.error) throw new Error('Photo envoyée, mais URL inaccessible : ' + signed.error.message);
          const saved = await db.from('discoveries').insert({ user_id: uid, plant_id: row.plant.id,
            latitude: row.position && row.position.lat, longitude: row.position && row.position.lng,
            confidence: row.score, photo_path: path }).select('id,discovered_at').single();
          if (saved.error) throw new Error('Enregistrement échoué : ' + saved.error.message);
          inserted = true;
          if (state.mode !== 'account' || state.user?.id !== uid) return;
          state.discoveries.unshift({ ...row, id: saved.data.id, date: saved.data.discovered_at,
            photoUrl: signed.data.signedUrl, photoPath: path, signedAt: Date.now(), pending: false });
        } catch (error) { if (!inserted) await storage.remove([path]); throw error; }
      }
      state.saveInProgress = false;
      app.navigation.closeDialog(resultDialog);
      app.navigation.showView('plantes');
    } catch (error) {
      el('encounter-error').textContent = error.message || 'Enregistrement impossible.';
    } finally {
      state.saveInProgress = false;
      button.disabled = false;
      el('exit-encounter').disabled = false;
      setButtonContent(button, 'Enregistrer la découverte', 'save');
    }
  }

  function updateImportLocation(position, source) {
    if (!state.current || state.encounterKind !== 'new') return;
    state.current.position = position; state.current.positionSource = source;
    el('result-location').textContent = app.inventory.formatLocation(position) + ' · Photo importée.';
    el('import-location-status').textContent = source === 'unknown' ? 'Lieu inconnu : aucune position ne sera enregistrée.' : source === 'current' ? 'Position actuelle choisie explicitement · ' + app.inventory.formatLocation(position) : 'Lieu choisi sur la carte · ' + app.inventory.formatLocation(position);
    ['unknown', 'current', 'map'].forEach(key => el('location-' + key).setAttribute('aria-pressed', String(source === key)));
  }

  function selectPickerPosition(position) {
    pickedPosition = { lat: position.lat, lng: position.lng };
    if (locationPickerMarker) locationPickerMarker.setLatLng([position.lat, position.lng]);
    else locationPickerMarker = L.marker([position.lat, position.lng]).addTo(locationPickerMap);
    el('location-picker-status').textContent = app.inventory.formatLocation(pickedPosition);
    el('location-picker-confirm').disabled = false;
  }

  function openLocationPicker() {
    if (!state.current || state.encounterKind !== 'new') return;
    if (!window.L) { el('import-location-status').textContent = 'La carte est indisponible. Vous pouvez laisser le lieu inconnu.'; return; }
    locationTarget = state.current; pickedPosition = null;
    el('location-picker-confirm').disabled = true; el('location-picker-status').textContent = 'Aucun lieu sélectionné.';
    el('location-picker').showModal();
    if (!locationPickerMap) {
      locationPickerMap = L.map('location-picker-map').setView([42.08, 9.08], 8);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 }).addTo(locationPickerMap);
      locationPickerMap.on('click', event => selectPickerPosition(event.latlng));
      locationPickerMap.getContainer().addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); selectPickerPosition(locationPickerMap.getCenter()); } });
    }
    if (locationPickerMarker) { locationPickerMarker.remove(); locationPickerMarker = null; }
    if (state.current.position) { locationPickerMap.setView([state.current.position.lat, state.current.position.lng], 12); selectPickerPosition(state.current.position); }
    setTimeout(() => locationPickerMap.invalidateSize(), 80);
  }

  async function captureAndAnalyze() {
    if (scanInProgress || photoPreparationInProgress) return;
    photoPreparationInProgress = true;
    const token = ++state.scanToken;
    const button = el('identify-live');
    button.disabled = true;
    try {
      const captured = await captureLivePhoto();
      if (token !== state.scanToken) return;
      state.photo = captured;
      el('photo-preview').src = state.photo.dataUrl;
      el('preview-area').hidden = false;
      photoPreparationInProgress = false;
      await analyzePhoto(token);
    } catch (error) { if (token === state.scanToken) scanError(error.message || 'Capture impossible.'); }
    finally { photoPreparationInProgress = false; button.disabled = false; }
  }

  function bindEvents() {
    el('take-photo').addEventListener('click', startCamera);
    el('stop-encounter-camera').addEventListener('click', () => {
      stopCamera();
      el('exit-encounter').focus();
    });
    el('stop-camera').addEventListener('click', () => {
      stopCamera();
      el('take-photo').focus();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && resultDialog.hidden) stopCamera();
    });
    window.addEventListener('pagehide', stopCamera);
    el('native-photo').addEventListener('click', () => el('camera-input').click());
    el('import-photo').addEventListener('click', () => {
      if (!scanInProgress && !photoPreparationInProgress) el('gallery-input').click();
    });
    el('camera-input').addEventListener('change', handlePhoto);
    el('gallery-input').addEventListener('change', handlePhoto);
    el('location-unknown').addEventListener('click', () => updateImportLocation(null, 'unknown'));
    el('location-map').addEventListener('click', openLocationPicker);
    el('location-current').addEventListener('click', async () => {
      const row = state.current; el('location-current').disabled = true;
      try { const position = await getPosition(); if (row !== state.current) return; if (position) updateImportLocation(position, 'current'); else el('import-location-status').textContent = 'Position refusée ou indisponible. Le lieu précédent est conservé.'; }
      finally { el('location-current').disabled = false; }
    });
    el('location-picker-cancel').addEventListener('click', () => el('location-picker').close());
    el('location-picker-confirm').addEventListener('click', () => { if (pickedPosition && state.current === locationTarget) updateImportLocation(pickedPosition, 'map'); el('location-picker').close(); });
    el('identify-live').addEventListener('click', captureAndAnalyze);
    el('retry-button').addEventListener('click', () => {
      if (state.cameraStream) {
        state.photo = null;
        el('preview-area').hidden = true;
        el('photo-preview').removeAttribute('src');
        clearScanError();
        el('identify-live').focus();
      } else if (state.photo) analyzePhoto();
    });
    el('save-encounter').addEventListener('click', saveEncounter);
  }

  return {
    stopCamera, detachScannerCamera, attachEncounterCamera, openScanner, identifierPlante, updateImportLocation, bindEvents
  };
}
