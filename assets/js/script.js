/* Maquis : application sans framework. Les secrets restent uniquement dans le Worker. */
(function () {
  'use strict';
  const cfg = window.MAQUIS_CONFIG || {};
  const demoKey = 'maquis.decouvertes.v1';
  const bucket = 'plant-photos';
  const questions = { caracteristiques: 'Caractéristiques', floraison: 'Floraison', recette: 'Recette', toxicite: 'Toxicité', legende: 'Légende' };
  const questionIcons = { caracteristiques: 'leaf', floraison: 'flower-2', recette: 'utensils', toxicite: 'triangle-alert', legende: 'book-open' };
  const el = id => document.getElementById(id);
  const views = { scanner: el('view-scanner'), plantes: el('view-plantes'), carte: el('view-carte') };
  const scanDialog = el('scan-dialog'), resultDialog = el('result-dialog'), authDialog = el('auth-dialog');
  const captureDialog = scanDialog.querySelector('.capture-dialog');
  const db = cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;
  let mode = null, user = null, discoveries = [], photo = null, current = null, activeDialog = null;
  let map = null, markers = null, audioPlayer = null, recorder = null, stream = null, chunks = [];
  const mapDiscoveryMarkers = new Map();
  let authTab = 'login', scanToken = 0, voiceReady = false, scanInProgress = false, photoPreparationInProgress = false;
  let cameraStream = null, scannerReturnFocus = null, encounter3d = null, encounterSequence = 0, saveInProgress = false;
  let selectedDiscovery = null, discoveryReturnFocus = null, encounterKind = 'new';
  let profileReturnFocus = null, signingOut = false;
  let deletingDiscovery = false, cleaningPhotos = false;
  let authPending = false, authReturnFocus = null, afterAuth = null;
  const initialAuthHash = new URLSearchParams(location.hash.slice(1));
  let recoveringPassword = initialAuthHash.get('type') === 'recovery' || new URL(location.href).searchParams.get('flow') === 'recovery';
  let locationPickerMap = null, locationPickerMarker = null, pickedPosition = null, locationTarget = null;
  let guidedPlants = [];
  let conversationHistory = [], conversationPlant = '', conversationRun = 0, conversationBusy = false;

  function createIcon(name) {
    const icon = document.createElement('i');
    icon.dataset.lucide = name;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }
  function renderIcons(root = document) {
    if (window.lucide) window.lucide.createIcons({ root, attrs: { 'aria-hidden': 'true', focusable: 'false', 'stroke-width': 1.8 } });
  }
  function setButtonContent(button, text, iconName) {
    const label = document.createElement('span'); label.textContent = text;
    button.replaceChildren(createIcon(iconName), label);
    renderIcons(button);
  }
  function updateAccountButtons() {
    const connected = mode === 'account' && Boolean(user);
    document.body.classList.toggle('is-guest', !mode);
    document.body.classList.toggle('is-connected', connected);
    const [label, icon] = mode ? ['Mon profil', 'user-round'] : ['Connexion', 'log-in'];
    document.querySelectorAll('[data-account]').forEach(button => {
      setButtonContent(button, label, icon);
      button.setAttribute('aria-label', connected ? 'Mon profil, compte connecté' : label);
    });
  }
  function requestAuth(next = null) {
    if (activeDialog === authDialog) return;
    if (activeDialog) closeDialog(activeDialog);
    authReturnFocus = document.activeElement;
    afterAuth = next;
    setAuthTab('login');
    openDialog(authDialog);
  }
  function finishAuth() {
    if (activeDialog !== authDialog) return;
    const next = afterAuth;
    closeDialog(authDialog, true);
    if (next) next();
  }
  function openProfile() {
    if (!mode) { requestAuth(); return; }
    if (deletingDiscovery || saveInProgress) return;
    profileReturnFocus = document.activeElement;
    if (activeDialog) closeDialog(activeDialog);
    const account = mode === 'account' && user;
    const metadata = account ? user.user_metadata || {} : {};
    el('profile-name').textContent = account ? metadata.display_name || metadata.full_name || (user.email || '').split('@')[0] || 'Votre carnet de nature' : 'Mon carnet local';
    el('profile-email').textContent = account ? user.email || '' : '';
    el('profile-email').hidden = !el('profile-email').textContent;
    el('profile-status').textContent = account ? 'Compte connecté' : 'Mode démo';
    el('profile-description').hidden = Boolean(account);
    el('profile-empty').hidden = discoveries.length > 0;
    el('profile-discoveries').textContent = discoveries.length;
    el('profile-species').textContent = new Set(discoveries.map(row => String(row.plant.scientific_name || row.plantId || row.plant.id || row.plant.common_name).trim().toLowerCase())).size;
    el('profile-places').textContent = mapPoints().length;
    el('profile-login').hidden = Boolean(account) || !db;
    el('profile-signout').hidden = !account;
    el('profile-message').textContent = '';
    openDialog(el('profile-dialog'));
  }
  function clearAccountSession() {
    scanToken++; mode = null; user = null; discoveries = []; selectedDiscovery = null;
    if (recoveringPassword) clearPasswordRecovery();
    if (activeDialog) closeDialog(activeDialog, true);
    updateAccountButtons();
    renderInventory();
    if (map) renderMap();
    showView('scanner');
  }
  async function signOutFromProfile() {
    if (signingOut || mode !== 'account' || !db || !user) return;
    signingOut = true; el('profile-signout').disabled = true; el('profile-message').textContent = '';
    const uid = user.id;
    try {
      const result = await db.auth.signOut();
      if (result.error) throw result.error;
      if (mode === 'account' && user && user.id === uid) clearAccountSession();
    } catch (error) { el('profile-message').textContent = error.message || 'La déconnexion a échoué. Réessayez.'; }
    finally { signingOut = false; el('profile-signout').disabled = false; }
  }

  function setCameraPending(pending) {
    const button = el('take-photo');
    button.disabled = pending;
    button.querySelector('span').textContent = pending ? 'Ouverture de la caméra…' : 'Ouvrir la caméra';
  }
  async function startCamera() {
    if (cameraStream || el('take-photo').disabled || scanInProgress || photoPreparationInProgress) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      scanError('La vidéo en direct est indisponible. Utilisez l’appareil photo ou importez une image.', { nativeCamera: true });
      return;
    }
    const token = scanToken;
    let live = null;
    setCameraPending(true);
    try {
      live = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (token !== scanToken || scanDialog.hidden) return;
      cameraStream = live;
      const video = el('scanner-video');
      video.srcObject = live;
      await video.play();
      if (token !== scanToken || scanDialog.hidden || cameraStream !== live) return;
      photo = null;
      el('preview-area').hidden = true;
      el('photo-preview').removeAttribute('src');
      setLiveScanner(true);
      clearScanError();
      el('identify-live').focus({ preventScroll: true });
    } catch (error) {
      if (token !== scanToken || scanDialog.hidden) return;
      if (live && cameraStream === live) stopCamera();
      const message = error.name === 'NotAllowedError'
        ? 'Autorisez la caméra dans votre navigateur, ou importez une photo.'
        : 'La caméra est indisponible. Utilisez l’appareil photo ou importez une image.';
      scanError(message, { nativeCamera: true });
    } finally {
      if (live && cameraStream !== live) live.getTracks().forEach(track => track.stop());
      if (token === scanToken && !scanDialog.hidden) setCameraPending(false);
    }
  }
  function stopCamera() {
    if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null;
    el('scanner-video').srcObject = null;
    el('encounter-video').srcObject = null;
    setLiveScanner(false);
    setCameraPending(false);
  }

  function setLiveScanner(live) {
    captureDialog.classList.toggle('is-camera-live', live);
    el('scanner-live').hidden = !live;
    el('take-photo').hidden = live;
    el('identify-live').hidden = !live;
    el('stop-camera').hidden = !live;
  }
  function captureLivePhoto() {
    const video = el('encounter-video').srcObject ? el('encounter-video') : el('scanner-video');
    if (!cameraStream || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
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
  function showBergerFallback() {
    el('berger-loading').hidden = true;
    el('berger-fallback').hidden = false;
    el('guide-avatar').classList.add('is-fallback');
  }
  async function startEncounter3D() {
    const sequence = ++encounterSequence;
    el('berger-loading').hidden = false;
    el('berger-fallback').hidden = true;
    el('guide-avatar').classList.remove('is-fallback');
    const timeout = setTimeout(() => { if (sequence === encounterSequence && !resultDialog.hidden) showBergerFallback(); }, 45000);
    try {
      if (!encounter3d) {
        const module = await import('./encounter3d.js');
        encounter3d = module.createEncounter3D({
          container: el('encounter-canvas'), overlay: resultDialog,
          onStatus: message => {
            el('encounter-mode').textContent = message;
            setButtonContent(el('encounter-ar'), encounter3d && encounter3d.isAR ? 'Quitter AR' : 'Activer AR', 'box');
          }
        });
      }
      if (sequence !== encounterSequence || resultDialog.hidden) return;
      await encounter3d.start();
      if (sequence !== encounterSequence || resultDialog.hidden) return;
      clearTimeout(timeout);
      el('berger-loading').hidden = true;
      el('berger-fallback').hidden = true;
      el('encounter-ar').hidden = !await encounter3d.isARSupported();
    } catch (_) {
      if (sequence === encounterSequence && !resultDialog.hidden) showBergerFallback();
    } finally { clearTimeout(timeout); }
  }

  function showView(name) {
    Object.entries(views).forEach(([key, view]) => { view.hidden = key !== name; });
    document.body.classList.toggle('is-home', name === 'scanner');
    document.querySelectorAll('.bottom-nav button, .home-navigation [data-view]').forEach(button => {
      const active = button.dataset.view === name;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    const navigation = document.querySelector('.bottom-nav');
    const navigationButtons = Array.from(navigation.querySelectorAll('button'));
    const activeIndex = navigationButtons.findIndex(button => button.dataset.view === name);
    if (activeIndex !== -1) navigation.style.setProperty('--nav-active', ((activeIndex + 0.5) / navigationButtons.length * 100) + '%');
    if (name === 'plantes') renderInventory();
    if (name === 'carte') { renderMap(); setTimeout(() => { if (map) map.invalidateSize(); }, 80); }
    if (mode === 'account' && (name === 'plantes' || name === 'carte')) refreshPhotos(name);
    window.scrollTo(0, 0);
  }
  function openDialog(dialog) {
    if (activeDialog) activeDialog.hidden = true;
    activeDialog = dialog; dialog.hidden = false; document.body.style.overflow = 'hidden';
    document.body.classList.toggle('is-immersive', dialog === scanDialog || dialog === resultDialog);
    document.body.classList.toggle('is-scanning', dialog === scanDialog);
    const first = dialog === authDialog ? el('auth-title') : dialog.querySelector('button');
    if (first) first.focus();
  }
  function closeDialog(dialog, force = false) {
    if (!force && ((dialog === el('discovery-dialog') && deletingDiscovery) ||
      (dialog === authDialog && (recoveringPassword || authPending)) ||
      (dialog === resultDialog && saveInProgress))) return;
    if (dialog === scanDialog) { scanToken++; stopCamera(); }
    if (dialog === resultDialog) {
      conversationRun++; conversationBusy = false;
      encounterSequence++;
      if (encounter3d) encounter3d.stop();
      stopCamera(); stopSpeech();
      if (recorder && recorder.state === 'recording') recorder.stop();
      current = null;
    }
    dialog.hidden = true; if (activeDialog === dialog) activeDialog = null;
    document.body.style.overflow = '';
    document.body.classList.remove('is-immersive');
    document.body.classList.remove('is-scanning');
    if (dialog === scanDialog) {
      if (scannerReturnFocus?.getClientRects().length) scannerReturnFocus.focus();
      scannerReturnFocus = null;
    }
    if (dialog === authDialog) {
      afterAuth = null;
      resetAuthPasswords();
      if (authReturnFocus?.isConnected) authReturnFocus.focus();
      authReturnFocus = null;
    }
    if (dialog === el('profile-dialog')) {
      if (profileReturnFocus && profileReturnFocus.isConnected) profileReturnFocus.focus();
      profileReturnFocus = null;
    }
    if (dialog === el('discovery-dialog')) {
      const target = discoveryReturnFocus && discoveryReturnFocus.isConnected ? discoveryReturnFocus :
        el('inventory-list').querySelector('.plant-card-open') || document.querySelector('.inventory-toolbar [data-view="scanner"]');
      if (target) target.focus();
      discoveryReturnFocus = null;
    }
  }
  function openScanner() {
    if (!mode) { requestAuth(openScanner); return; }
    if (activeDialog === scanDialog) { startCamera(); return; }
    scanToken++;
    if (activeDialog) closeDialog(activeDialog);
    scannerReturnFocus = document.activeElement;
    showView('scanner'); photo = null;
    el('photo-preview').removeAttribute('src'); el('preview-area').hidden = true;
    el('scan-progress').hidden = true;
    clearScanError();
    el('demo-choice').hidden = mode !== 'demo'; el('demo-plant').value = '';
    el('camera-input').value = ''; el('gallery-input').value = '';
    openDialog(scanDialog);
    startCamera();
  }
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
      localStorage.setItem(demoKey, JSON.stringify(discoveries.map(row => ({
        id: row.id, plantId: row.plantId, photo: row.photoUrl, date: row.date, position: row.position
      })))); return true;
    } catch (_) { return false; }
  }
  function enterDemo() {
    scanToken++; mode = 'demo'; user = null; discoveries = loadDemo();
    updateAccountButtons();
    el('inventory-subtitle').textContent = 'Mode démo · découvertes enregistrées sur cet appareil.';
    renderInventory();
    finishAuth();
  }
  async function enterAccount(session) {
    if (recoveringPassword) return;
    if (!session || !session.user) return;
    const uid = session.user.id;
    const changed = mode !== 'account' || user?.id !== uid;
    mode = 'account'; user = session.user;
    updateAccountButtons();
    el('inventory-subtitle').textContent = 'Vos découvertes personnelles, enregistrées dans votre compte.';
    if (changed) {
      discoveries = [];
      renderInventory();
      if (!views.carte.hidden) renderMap();
    }
    finishAuth();
    if (changed) {
      await checkServices();
      if (mode === 'account' && user?.id === uid) await loadAccountDiscoveries(uid);
    }
  }
  async function checkServices() {
    voiceReady = false;
    if (!cfg.workerUrl) return;
    try {
      const response = await fetch(cfg.workerUrl.replace(/\/$/, '') + '/health');
      if (response.ok) voiceReady = Boolean((await response.json()).voice);
    } catch (_) { /* Le mode vocal local reste disponible. */ }
  }
  async function loadAccountDiscoveries(uid) {
    const query = await db.from('discoveries').select('id,discovered_at,latitude,longitude,confidence,photo_path,plants(id,scientific_name,common_name,summary,corsica_status,facts)').eq('user_id', uid).order('discovered_at', { ascending: false });
    if (mode !== 'account' || !user || user.id !== uid) return;
    if (query.error) { el('inventory-subtitle').textContent = 'Chargement impossible : ' + query.error.message; return; }
    const rows = await Promise.all((query.data || []).map(async row => {
      const signed = await db.storage.from(bucket).createSignedUrl(row.photo_path, 3600);
      return { id: row.id, plant: row.plants || { common_name: 'Plante', scientific_name: '', summary: '' }, photoPath: row.photo_path,
        photoUrl: signed.error ? '' : signed.data.signedUrl, photoError: Boolean(signed.error),
        signedAt: signed.error ? 0 : Date.now(),
        date: row.discovered_at, position: row.latitude == null ? null : { lat: row.latitude, lng: row.longitude }, score: row.confidence };
    }));
    if (mode === 'account' && user && user.id === uid) { discoveries = rows; renderInventory(); if (!views.carte.hidden) renderMap(); }
  }
  async function refreshPhotos(viewName) {
    const uid = user && user.id;
    const stale = discoveries.filter(row => row.photoPath && (!row.signedAt || Date.now() - row.signedAt > 50 * 60 * 1000));
    if (!stale.length) return;
    await Promise.all(stale.map(async row => {
      const signed = await db.storage.from(bucket).createSignedUrl(row.photoPath, 3600);
      if (mode !== 'account' || !user || user.id !== uid) return;
      row.photoUrl = signed.error ? '' : signed.data.signedUrl;
      row.photoError = Boolean(signed.error);
      row.signedAt = signed.error ? 0 : Date.now();
    }));
    if (mode === 'account' && user && user.id === uid) {
      if (viewName === 'plantes' && !views.plantes.hidden) renderInventory();
      if (viewName === 'carte' && !views.carte.hidden) renderMap();
    }
  }

  // Montre immédiatement le fichier, puis en conserve une copie JPEG légère du même cliché.
  function preparePhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) { reject(new Error('Choisissez une image.')); return; }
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
    photoPreparationInProgress = true; photo = null;
    const token = ++scanToken;
    stopCamera();
    clearScanError();
    try {
      const preparation = preparePhoto(file); // L'aperçu est posé avant le travail asynchrone.
      scanStatus('Préparation de la photo…');
      const ready = await preparation;
      if (token !== scanToken) return;
      photo = ready; el('photo-preview').src = ready.dataUrl;
      photoPreparationInProgress = false;
      await analyzePhoto(token);
    } catch (error) {
      if (token === scanToken) {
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
    retry.hidden = nativeCamera || (!cameraStream && !photo);
    retry.textContent = cameraStream ? 'Reprendre la photo' : 'Relancer l’analyse';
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
  async function workerRequest(route, body, multipart) {
    if (!cfg.workerUrl) throw new Error('API de reconnaissance non configurée');
    if (!db || !user) throw new Error('Connectez-vous pour utiliser ce service.');
    let session;
    try { session = await db.auth.getSession(); }
    catch (_) { throw new Error('Connexion à votre compte indisponible. Vérifiez votre connexion Internet puis reconnectez-vous.'); }
    if (session.error) throw new Error('Session Supabase indisponible : ' + session.error.message);
    if (!session.data.session) throw new Error('Session expirée. Reconnectez-vous.');
    const headers = { Authorization: 'Bearer ' + session.data.session.access_token };
    if (!multipart) headers['Content-Type'] = 'application/json';
    const apiUrl = cfg.workerUrl.replace(/\/$/, '');
    let response;
    try {
      response = await fetch(apiUrl + route, {
        method: 'POST', headers, body: multipart ? body : JSON.stringify(body)
      });
    } catch (_) {
      let health;
      try { health = await fetch(apiUrl + '/health', { cache: 'no-store' }); }
      catch (_) { throw new Error('API injoignable depuis ce navigateur. Vérifiez votre connexion Internet et réessayez.'); }
      if (!health.ok) throw new Error('API inaccessible depuis cette adresse (' + location.origin + ').');
      throw new Error('Envoi vers l’API bloqué par le navigateur. Réessayez après avoir désactivé un bloqueur ou un VPN.');
    }
    if (!response.ok) {
      const details = await response.json().catch(() => ({}));
      throw new Error(details.error || 'Service indisponible.');
    }
    return response;
  }
  // Point de branchement Pl@ntNet. La clé reste dans les variables du Cloudflare Worker.
  async function identifierPlante(blob) {
    if (!blob) throw new Error('Aucune photo à analyser.');
    if (mode === 'demo') {
      const id = el('demo-plant').value;
      if (!id || !window.PLANTES[id]) throw new Error('En mode démo, choisissez une plante pour simuler la reconnaissance.');
      return { demo: true, recognized: true, plantId: id, scientificName: window.PLANTES[id].latin,
        commonName: window.PLANTES[id].nom, score: null, bestMatch: window.PLANTES[id].latin,
        results: [{ species: { scientificNameWithoutAuthor: window.PLANTES[id].latin }, score: null }] };
    }
    const form = new FormData(); form.append('image', blob, 'plante.jpg');
    return (await workerRequest('/identify', form, true)).json();
  }
  window.identifierPlante = identifierPlante;

  async function analyzePhoto(token) {
    if (!photo || scanInProgress) return;
    scanInProgress = true;
    token = token || ++scanToken;
    const originalMode = mode, uid = user && user.id;
    try {
      scanStatus('Analyse de la plante…');
      const found = await identifierPlante(photo.blob);
      if (token !== scanToken || mode !== originalMode || (mode === 'account' && (!user || user.id !== uid))) return;
      console.info('[Pl@ntNet] Résultat', { scientificName: found.scientificName || null, score: found.score ?? null,
        recognized: found.recognized, bestMatch: found.bestMatch || null });
      if (found.recognized === false || !Array.isArray(found.results) || !found.results.length) {
        console.info('[Pl@ntNet] Rejet : aucune plante détectée');
        throw new Error('La reconnaissance n’a renvoyé aucun résultat. Réessayez ou choisissez une autre photo.');
      }
      if (mode === 'demo') {
        if (photo.source !== 'upload') scanStatus('Recherche de votre position…');
        const position = photo.source === 'upload' ? null : await getPosition();
        if (token !== scanToken) return;
        const row = { id: crypto.randomUUID(), plantId: found.plantId, plant: localPlant(found.plantId),
          photoUrl: photo.dataUrl, date: new Date().toISOString(), position, score: null, demo: true };
        showResult(row, 'Prenez la photo pour ajouter cette plante à votre herbier.');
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
      if (photo.source !== 'upload') scanStatus('Recherche de votre position…');
      const position = photo.source === 'upload' ? null : await getPosition();
      if (token !== scanToken || mode !== 'account' || !user || user.id !== uid) return;
      const row = { id: crypto.randomUUID(), plant: match.data, photoUrl: photo.dataUrl,
        date: new Date().toISOString(), position, score, pending: true };
      showResult(row, 'Prenez la photo pour enregistrer la découverte.');
    } catch (error) { if (token === scanToken) scanError(error.message || 'Analyse impossible.'); }
    finally { scanInProgress = false; }
  }

  async function saveEncounter() {
    if (!current || saveInProgress || encounterKind !== 'new') return;
    saveInProgress = true;
    const button = el('save-encounter');
    button.disabled = true;
    el('exit-encounter').disabled = true;
    el('encounter-error').textContent = '';
    setButtonContent(button, 'Enregistrement…', 'loader-circle');
    button.querySelector('svg, i').classList.add('icon-spin');
    try {
      // Une importation conserve la photo choisie ; un scan en direct prend un nouveau cliché.
      const finalPhoto = photo && photo.source === 'upload' ? photo :
        (cameraStream && !(encounter3d && encounter3d.isAR)
          ? await captureLivePhoto().catch(() => photo) : photo);
      if (!finalPhoto || !finalPhoto.blob) throw new Error('Photo indisponible.');
      const row = current;
      if (mode === 'demo') {
        row.photoUrl = finalPhoto.dataUrl;
        row.date = new Date().toISOString();
        discoveries.unshift(row);
        if (!saveDemo()) {
          discoveries.shift();
          throw new Error('Mémoire locale pleine. Libérez de la place avant d’enregistrer.');
        }
      } else {
        if (!db || !user) throw new Error('Votre session a expiré.');
        const uid = user.id;
        const path = uid + '/' + crypto.randomUUID() + '.jpg';
        const storage = db.storage.from(bucket);
        const uploaded = await storage.upload(path, finalPhoto.blob, { contentType: 'image/jpeg', upsert: false });
        if (uploaded.error) throw new Error('Envoi de la photo échoué : ' + uploaded.error.message);
        let inserted = false;
        try {
          if (mode !== 'account' || !user || user.id !== uid) throw new Error('Session interrompue.');
          const signed = await storage.createSignedUrl(path, 3600);
          if (signed.error) throw new Error('Photo envoyée, mais URL inaccessible : ' + signed.error.message);
          const saved = await db.from('discoveries').insert({ user_id: uid, plant_id: row.plant.id,
            latitude: row.position && row.position.lat, longitude: row.position && row.position.lng,
            confidence: row.score, photo_path: path }).select('id,discovered_at').single();
          if (saved.error) throw new Error('Enregistrement échoué : ' + saved.error.message);
          inserted = true;
          if (mode !== 'account' || user?.id !== uid) return;
          discoveries.unshift({ ...row, id: saved.data.id, date: saved.data.discovered_at,
            photoUrl: signed.data.signedUrl, photoPath: path, signedAt: Date.now(), pending: false });
        } catch (error) { if (!inserted) await storage.remove([path]); throw error; }
      }
      saveInProgress = false;
      closeDialog(resultDialog);
      showView('plantes');
    } catch (error) {
      el('encounter-error').textContent = error.message || 'Enregistrement impossible.';
    } finally {
      saveInProgress = false;
      button.disabled = false;
      el('exit-encounter').disabled = false;
      setButtonContent(button, photo && photo.source === 'upload' ? 'Enregistrer cette photo' : 'Photographier et enregistrer', photo && photo.source === 'upload' ? 'save' : 'camera');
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
  function showResult(row, note, options = {}) {
    current = row;
    conversationRun++; conversationBusy = false;
    if (conversationPlant !== row.plant.scientific_name) { conversationHistory = []; conversationPlant = row.plant.scientific_name; }
    renderConversationHistory(); el('written-question').value = ''; el('send-question').disabled = false;
    encounterKind = options.kind || 'new';
    resultDialog.classList.toggle('has-imported-photo', photo && photo.source === 'upload');
    el('result-photo').hidden = !row.photoUrl;
    if (row.photoUrl) el('result-photo').src = row.photoUrl; else el('result-photo').removeAttribute('src');
    el('result-title').textContent = row.plant.common_name;
    el('result-latin').textContent = row.plant.scientific_name;
    el('result-summary').textContent = row.plant.summary;
    el('result-date').textContent = row.date ? formatDate(row.date) : '';
    el('result-date').hidden = !row.date || encounterKind === 'new';
    el('result-location').textContent = encounterKind === 'guided' ? note : formatLocation(row.position) + ' · ' + note;
    el('conversation-error').textContent = ''; el('conversation-question').hidden = true;
    el('voice-status').textContent = row.demo || !voiceReady ? 'Voix de démonstration du navigateur' : 'Conversation vocale avec le berger';
    const box = el('question-buttons'); box.replaceChildren();
    const availableQuestions = encounterKind === 'guided' ? { caracteristiques: 'Caractéristiques et apparence', floraison: 'Floraison', milieu: 'Dans quel milieu pousse-t-elle ?', lieux: 'Où pousse-t-elle ?' } : questions;
    Object.entries(availableQuestions).forEach(([key, label]) => {
      const button = document.createElement('button'); button.type = 'button'; setButtonContent(button, label, questionIcons[key] || (key === 'lieux' ? 'map-pin' : 'trees'));
      button.addEventListener('click', () => {
        box.querySelectorAll('button').forEach(item => item.classList.remove('is-selected'));
        button.classList.add('is-selected'); askQuestion(label, key);
      }); box.append(button);
    });
    openDialog(resultDialog);
    el('encounter-error').textContent = '';
    el('encounter-mode').textContent = 'Superposition 3D · sans ancrage réel';
    el('encounter-ar').hidden = true;
    el('save-encounter').disabled = false;
    el('save-encounter').hidden = encounterKind !== 'new';
    el('guided-scan').hidden = encounterKind !== 'guided';
    el('import-location').hidden = encounterKind !== 'new' || !photo || photo.source !== 'upload';
    if (!el('import-location').hidden) updateImportLocation(null, 'unknown');
    setButtonContent(el('save-encounter'), photo && photo.source === 'upload' ? 'Enregistrer cette photo' : 'Photographier et enregistrer', photo && photo.source === 'upload' ? 'save' : 'camera');
    const encounterVideo = el('encounter-video');
    encounterVideo.srcObject = cameraStream;
    encounterVideo.hidden = !cameraStream;
    if (row.photoUrl) el('encounter-still').src = row.photoUrl; else el('encounter-still').removeAttribute('src');
    el('encounter-still').hidden = Boolean(cameraStream) || !row.photoUrl;
    if (cameraStream) encounterVideo.play().catch(() => {});
    startEncounter3D();
    playAnswer('Bonjour ! Voici ' + row.plant.common_name + '. ' + row.plant.summary);
  }
  function updateImportLocation(position, source) {
    if (!current || encounterKind !== 'new') return;
    current.position = position; current.positionSource = source;
    el('result-location').textContent = formatLocation(position) + ' · Photo importée.';
    el('import-location-status').textContent = source === 'unknown' ? 'Lieu inconnu : aucune position ne sera enregistrée.' : source === 'current' ? 'Position actuelle choisie explicitement · ' + formatLocation(position) : 'Lieu choisi sur la carte · ' + formatLocation(position);
    ['unknown', 'current', 'map'].forEach(key => el('location-' + key).setAttribute('aria-pressed', String(source === key)));
  }
  async function openGuidedSearch() {
    if (activeDialog && activeDialog !== authDialog) closeDialog(activeDialog);
    el('guided-error').textContent = ''; el('start-guided').disabled = true; el('guided-plant').replaceChildren();
    openDialog(el('guided-dialog'));
    try {
      if (mode === 'account' && user) {
        const uid = user.id;
        const result = await db.from('plants').select('*').order('common_name');
        if (result.error) throw result.error;
        if (!user || user.id !== uid) return;
        guidedPlants = result.data || [];
      } else guidedPlants = Object.keys(window.PLANTES).map(id => ({ ...localPlant(id), demoId: id }));
      guidedPlants.forEach((plant, index) => { const option = document.createElement('option'); option.value = index; option.textContent = plant.common_name + ' · ' + plant.scientific_name; el('guided-plant').append(option); });
      if (!guidedPlants.length) throw new Error('Aucune plante disponible dans le catalogue.');
      el('start-guided').disabled = false;
    } catch (error) { el('guided-error').textContent = 'Catalogue indisponible : ' + error.message; }
  }
  function startGuidedSearch() {
    const plant = guidedPlants[Number(el('guided-plant').value)]; if (!plant) return;
    closeDialog(el('guided-dialog')); scanToken++; stopCamera(); photo = null;
    showResult({ id: 'guided-' + plant.scientific_name, plant, photoUrl: '', date: null, position: null, demo: mode !== 'account' }, 'Recherche guidée · Aucun enregistrement.', { kind: 'guided' });
  }
  function selectPickerPosition(position) {
    pickedPosition = { lat: position.lat, lng: position.lng };
    if (locationPickerMarker) locationPickerMarker.setLatLng([position.lat, position.lng]);
    else locationPickerMarker = L.marker([position.lat, position.lng]).addTo(locationPickerMap);
    el('location-picker-status').textContent = formatLocation(pickedPosition);
    el('location-picker-confirm').disabled = false;
  }
  function openLocationPicker() {
    if (!current || encounterKind !== 'new') return;
    if (!window.L) { el('import-location-status').textContent = 'La carte est indisponible. Vous pouvez laisser le lieu inconnu.'; return; }
    locationTarget = current; pickedPosition = null;
    el('location-picker-confirm').disabled = true; el('location-picker-status').textContent = 'Aucun lieu sélectionné.';
    el('location-picker').showModal();
    if (!locationPickerMap) {
      locationPickerMap = L.map('location-picker-map').setView([42.08, 9.08], 8);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 }).addTo(locationPickerMap);
      locationPickerMap.on('click', event => selectPickerPosition(event.latlng));
      locationPickerMap.getContainer().addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); selectPickerPosition(locationPickerMap.getCenter()); } });
    }
    if (locationPickerMarker) { locationPickerMarker.remove(); locationPickerMarker = null; }
    if (current.position) { locationPickerMap.setView([current.position.lat, current.position.lng], 12); selectPickerPosition(current.position); }
    setTimeout(() => locationPickerMap.invalidateSize(), 80);
  }
  async function openDiscovery(id, confirmDelete = false) {
    const row = discoveries.find(item => item.id === id);
    if (!row || deletingDiscovery) return;
    discoveryReturnFocus = document.activeElement;
    selectedDiscovery = row;
    el('delete-confirmation').hidden = true; el('detail-retry-cleanup').hidden = true;
    el('discovery-delete').hidden = false; el('discovery-talk').disabled = false;
    el('discovery-title').textContent = row.plant.common_name;
    el('discovery-latin').textContent = row.plant.scientific_name;
    el('discovery-summary').textContent = row.plant.summary || 'Aucune description disponible.';
    el('discovery-date').dateTime = row.date; el('discovery-date').textContent = formatDate(row.date);
    el('discovery-location').textContent = formatLocation(row.position);
    el('discovery-error').textContent = '';
    const facts = el('discovery-facts'); facts.replaceChildren();
    Object.entries(row.plant.facts || row.plant.questions || {}).forEach(([key, value]) => {
      if (typeof value !== 'string' || !value) return;
      const title = document.createElement('dt'); title.textContent = questions[key] || ({ lieux: 'Lieux', usages: 'Usages', milieu: 'Milieu' }[key] || key);
      const text = document.createElement('dd'); text.textContent = value; facts.append(title, text);
    });
    const image = el('discovery-photo'); image.hidden = !row.photoUrl;
    if (row.photoUrl) image.src = row.photoUrl; else image.removeAttribute('src');
    image.alt = 'Votre photo de ' + row.plant.common_name;
    openDialog(el('discovery-dialog'));
    if (confirmDelete) requestDiscoveryDeletion();
    if (row.photoPath && mode === 'account' && (!row.signedAt || Date.now() - row.signedAt > 50 * 60 * 1000)) {
      const uid = user && user.id;
      const signed = await db.storage.from(bucket).createSignedUrl(row.photoPath, 3600);
      if (!user || user.id !== uid || selectedDiscovery !== row) return;
      if (signed.error) el('discovery-error').textContent = 'Photo indisponible : ' + signed.error.message;
      else { row.photoUrl = signed.data.signedUrl; row.signedAt = Date.now(); image.src = row.photoUrl; image.hidden = false; }
    }
  }
  function requestDiscoveryDeletion() {
    if (!selectedDiscovery || deletingDiscovery) return;
    el('delete-confirmation-text').textContent = 'Supprimer votre découverte de ' + selectedDiscovery.plant.common_name + ' du ' + formatDate(selectedDiscovery.date) + ' ?';
    el('delete-confirmation').hidden = false;
    el('cancel-delete').focus();
  }
  function talkToSavedDiscovery() {
    const row = selectedDiscovery;
    if (!row || !discoveries.includes(row)) return;
    closeDialog(el('discovery-dialog')); scanToken++; stopCamera(); photo = null;
    showResult(row, 'Observation enregistrée · Conversation avec le berger.', { kind: 'saved' });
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
    const paths = mode === 'account' && user ? pendingPhotos(user.id) : [];
    el('photo-cleanup').hidden = !paths.length;
    el('photo-cleanup-message').textContent = paths.length + ' photo(s) privée(s) restent à supprimer après une suppression partielle.';
  }
  async function retryPhotoCleanup() {
    if (cleaningPhotos || mode !== 'account' || !user) return;
    const uid = user.id, paths = pendingPhotos(uid); if (!paths.length) return;
    cleaningPhotos = true; el('retry-photo-cleanup').disabled = true; el('detail-retry-cleanup').disabled = true;
    try {
      const result = await db.storage.from(bucket).remove(paths);
      if (result.error) throw result.error;
      if (!storePendingPhotos(uid, pendingPhotos(uid).filter(path => !paths.includes(path)))) throw new Error('Photos supprimées, mais le suivi local n’a pas pu être actualisé.');
      if (user && user.id === uid) { renderPhotoCleanup(); el('detail-retry-cleanup').hidden = true; el('discovery-error').textContent = 'La suppression de la photo est terminée.'; }
    } catch (error) {
      if (user && user.id === uid) { el('photo-cleanup-message').textContent = 'Suppression des photos toujours incomplète : ' + error.message; el('discovery-error').textContent = error.message; }
    } finally { cleaningPhotos = false; el('retry-photo-cleanup').disabled = false; el('detail-retry-cleanup').disabled = false; }
  }
  async function deleteSelectedDiscovery() {
    const row = selectedDiscovery;
    if (!row || deletingDiscovery || el('delete-confirmation').hidden) return;
    const originalMode = mode, uid = user && user.id;
    deletingDiscovery = true; el('confirm-delete').disabled = true; el('cancel-delete').disabled = true; el('discovery-talk').disabled = true;
    el('discovery-error').textContent = '';
    try {
      if (mode === 'demo') {
        const previous = discoveries; discoveries = discoveries.filter(item => item.id !== row.id);
        if (!saveDemo()) { discoveries = previous; throw new Error('La suppression n’a pas pu être enregistrée sur cet appareil.'); }
      } else {
        if (!uid || !db || !row.photoPath || !row.photoPath.startsWith(uid + '/')) throw new Error('La propriété de cette photo n’a pas pu être vérifiée.');
        const result = await db.from('discoveries').delete().eq('user_id', uid).eq('id', row.id).select('id');
        if (result.error) throw result.error;
        if (!result.data || !result.data.some(item => item.id === row.id)) throw new Error('Observation non supprimée : session expirée ou accès refusé.');
        if (mode === originalMode && user && user.id === uid) discoveries = discoveries.filter(item => item.id !== row.id);
        const queued = storePendingPhotos(uid, [...pendingPhotos(uid), row.photoPath]);
        let removed;
        try { removed = await db.storage.from(bucket).remove([row.photoPath]); }
        catch (error) { removed = { error }; }
        if (removed.error) {
          if (mode === originalMode && user && user.id === uid) {
            selectedDiscovery = null; renderInventory(); if (map) renderMap();
            el('delete-confirmation').hidden = true; el('discovery-delete').hidden = true;
            el('detail-retry-cleanup').hidden = !queued;
            el('discovery-error').textContent = 'Observation supprimée, mais sa photo privée reste stockée : ' + removed.error.message + (queued ? ' Vous pouvez réessayer.' : ' Le suivi local est indisponible. Chemin de la photo à supprimer : ' + row.photoPath);
          }
          return;
        }
        if (queued) storePendingPhotos(uid, pendingPhotos(uid).filter(path => path !== row.photoPath));
      }
      if (mode === originalMode && (originalMode === 'demo' || (user && user.id === uid))) {
        selectedDiscovery = null; renderInventory(); if (map) renderMap();
        deletingDiscovery = false; closeDialog(el('discovery-dialog'));
      }
    } catch (error) { el('discovery-error').textContent = error.message || 'Suppression impossible.'; }
    finally { deletingDiscovery = false; el('confirm-delete').disabled = false; el('cancel-delete').disabled = false; el('discovery-talk').disabled = !selectedDiscovery; }
  }
  function stopSpeech() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (audioPlayer) { audioPlayer.pause(); audioPlayer.src = ''; audioPlayer = null; }
    el('guide-avatar').classList.remove('is-speaking');
  }
  function browserSpeech(text) {
    el('voice-status').textContent = 'Réponse · voix locale du navigateur';
    if (!('speechSynthesis' in window)) return;
    const speech = new SpeechSynthesisUtterance(text); speech.lang = 'fr-FR'; speech.rate = 0.95;
    speech.onstart = () => el('guide-avatar').classList.add('is-speaking');
    speech.onend = speech.onerror = () => el('guide-avatar').classList.remove('is-speaking');
    speechSynthesis.speak(speech);
  }
  async function playAnswer(text) {
    stopSpeech(); el('guide-text').textContent = text;
    if (mode !== 'account' || !voiceReady) { browserSpeech(text); return; }
    const resultId = current && current.id;
    try {
      el('voice-status').textContent = 'Préparation de la voix…';
      const response = await workerRequest('/speak', { text });
      const url = URL.createObjectURL(await response.blob());
      if (resultDialog.hidden || !current || current.id !== resultId) { URL.revokeObjectURL(url); return; }
      const audio = new Audio(url); audioPlayer = audio;
      audio.onplay = () => { el('voice-status').textContent = 'Réponse · le berger vous répond'; el('guide-avatar').classList.add('is-speaking'); };
      audio.onended = audio.onerror = () => { el('guide-avatar').classList.remove('is-speaking'); URL.revokeObjectURL(url); };
      await audio.play();
    } catch (_) { browserSpeech(text); }
  }
  function renderConversationHistory() {
    const list = el('conversation-history'); list.replaceChildren();
    conversationHistory.forEach(item => {
      const li = document.createElement('li'), heading = document.createElement('strong'), answer = document.createElement('p');
      heading.textContent = 'Vous : ' + item.question; answer.textContent = item.answer; li.append(heading, answer); list.append(li);
    });
  }
  function localTopic(question) {
    const value = question.toLocaleLowerCase('fr');
    if (/fleur|quand|saison|période/.test(value)) return 'floraison';
    if (/milieu|habitat|sol|altitude/.test(value)) return 'milieu';
    if (/où|lieu|pousse|trouve/.test(value)) return 'lieux';
    if (/tox|danger|manger|consomm/.test(value)) return 'toxicite';
    if (/recette|cuisine/.test(value)) return 'recette';
    if (/légende|conte|histoire/.test(value)) return 'legende';
    if (/feuille|taille|couleur|caract|apparence/.test(value)) return 'caracteristiques';
    return /^(et|elle|il|aussi|encore|cela)\b/.test(value) && conversationHistory.length ? conversationHistory[conversationHistory.length - 1].topic : 'inconnu';
  }
  async function askQuestion(question, key) {
    if (!current || conversationBusy) return;
    question = String(question || '').trim().slice(0, 500); if (!question) return;
    const resultId = current.id;
    const run = ++conversationRun;
    conversationBusy = true; el('send-question').disabled = true;
    el('question-buttons').querySelectorAll('button').forEach(button => { button.disabled = true; });
    el('conversation-error').textContent = '';
    try {
      el('voice-status').textContent = 'Traitement · recherche dans les informations du catalogue…';
      let data;
      if (current.demo) {
        const topic = key || localTopic(question);
        data = { topic, answer: (current.plant.facts && current.plant.facts[topic]) || (current.plant.questions && current.plant.questions[topic]) || 'Je n’ai pas d’information documentée disponible sur ce sujet pour ' + current.plant.common_name + '.' };
      } else {
        const response = await workerRequest('/chat', { question, topic: key, scientificName: current.plant.scientific_name, history: conversationHistory.map(item => ({ question: item.question, topic: item.topic })) });
        data = await response.json();
      }
      if (resultDialog.hidden || !current || current.id !== resultId || run !== conversationRun) return;
      conversationHistory.push({ question, topic: data.topic || 'inconnu', answer: data.answer }); conversationHistory = conversationHistory.slice(-6);
      renderConversationHistory(); await playAnswer(data.answer);
    } catch (error) { if (run === conversationRun) { el('conversation-error').textContent = error.message; el('voice-status').textContent = 'Erreur · la réponse n’a pas pu être obtenue.'; } }
    finally { if (run === conversationRun) { conversationBusy = false; el('send-question').disabled = false; el('question-buttons').querySelectorAll('button').forEach(button => { button.disabled = false; }); } }
  }
  async function toggleMicrophone() {
    const button = el('microphone-button');
    if (!current || current.demo || !voiceReady) { el('conversation-error').textContent = 'Conversation IA non configurée. Les questions écrites et la voix de démonstration restent disponibles.'; return; }
    if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { el('conversation-error').textContent = 'Le microphone nécessite HTTPS et un navigateur compatible.'; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true }); chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        button.classList.remove('is-recording'); setButtonContent(button, 'Poser une question', 'mic');
        button.setAttribute('aria-label', 'Poser une question orale');
        if (resultDialog.hidden) return;
        const sound = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }); if (!sound.size) return;
        try {
          el('voice-status').textContent = 'Transcription de votre question…';
          const form = new FormData(); form.append('audio', sound, 'question.' + (sound.type.includes('mp4') ? 'mp4' : 'webm'));
          const data = await (await workerRequest('/transcribe', form, true)).json();
          el('conversation-question').textContent = 'Vous : ' + data.text; el('conversation-question').hidden = false;
          await askQuestion(data.text);
        } catch (error) { el('conversation-error').textContent = error.message; }
      };
      stopSpeech(); recorder.start(); button.classList.add('is-recording'); setButtonContent(button, 'Terminer la question', 'square');
      button.setAttribute('aria-label', 'Terminer la question orale');
      el('voice-status').textContent = 'Écoute · enregistrement de votre question…'; el('conversation-error').textContent = '';
    } catch (_) { el('conversation-error').textContent = 'Accès au microphone refusé ou indisponible.'; }
  }
  function renderInventory() {
    const list = el('inventory-list'); list.replaceChildren();
    list.dataset.count = discoveries.length;
    el('inventory-empty').hidden = discoveries.length > 0;
    const count = document.createElement('span'); count.className = 'inventory-count-value'; count.textContent = discoveries.length;
    const countLabel = document.createElement('span'); countLabel.className = 'inventory-count-label'; countLabel.textContent = discoveries.length > 1 ? ' observations' : ' observation';
    el('inventory-count').replaceChildren(count, countLabel);
    const speciesCount = new Set(discoveries.map(row => String(row.plant.scientific_name || row.plantId || row.plant.id || row.plant.common_name).trim().toLowerCase())).size;
    el('inventory-species').textContent = speciesCount + (speciesCount > 1 ? ' espèces différentes' : ' espèce différente');
    renderPhotoCleanup();
    const latest = discoveries.reduce((best, row) => !best || new Date(row.date) > new Date(best.date) ? row : best, null);
    discoveries.forEach(row => {
      const card = document.createElement('article'); card.className = 'plant-card';
      if (row === latest) card.classList.add('plant-card-featured');
      const media = document.createElement('div'); media.className = 'plant-card-media';
      const image = document.createElement('img'); image.className = 'plant-card-photo';
      if (row.photoUrl) image.src = row.photoUrl;
      image.alt = row.photoUrl ? 'Votre photo de ' + row.plant.common_name : 'Photo indisponible';
      image.loading = row === latest ? 'eager' : 'lazy'; image.decoding = 'async';
      media.append(image);
      const body = document.createElement('div'); body.className = 'plant-card-body';
      if (row === latest) { const label = document.createElement('span'); label.className = 'latest-label'; label.textContent = 'Dernière découverte'; body.append(label); }
      const date = document.createElement('time'); date.className = 'plant-card-date'; date.dateTime = row.date; date.textContent = formatDate(row.date);
      const title = document.createElement('h2'); title.textContent = row.plant.common_name;
      const latin = document.createElement('p'); latin.className = 'latin-name'; latin.textContent = row.plant.scientific_name;
      const summary = document.createElement('p'); summary.className = 'plant-card-description'; summary.textContent = row.plant.summary;
      const location = document.createElement('p'); location.className = 'plant-card-location'; location.append(createIcon('map-pin'), document.createTextNode(formatLocation(row.position))); renderIcons(location);
      body.append(date, title, latin, summary, location);
      if (row.photoError) { const error = document.createElement('p'); error.className = 'form-message'; error.textContent = 'Photo indisponible : reconnectez-vous et réessayez.'; body.append(error); }
      const actions = document.createElement('div'); actions.className = 'plant-card-actions';
      const openButton = document.createElement('button'); openButton.type = 'button'; openButton.className = 'plant-card-open';
      openButton.textContent = 'Voir la fiche';
      openButton.setAttribute('aria-label', 'Ouvrir la fiche de ' + row.plant.common_name + ', ' + formatDate(row.date));
      openButton.addEventListener('click', () => openDiscovery(row.id));
      const deleteButton = document.createElement('button'); deleteButton.type = 'button'; deleteButton.className = 'plant-card-delete';
      deleteButton.append(createIcon('trash-2'), document.createTextNode('Supprimer'));
      deleteButton.setAttribute('aria-label', 'Supprimer la découverte de ' + row.plant.common_name + ', ' + formatDate(row.date));
      deleteButton.addEventListener('click', () => openDiscovery(row.id, true));
      actions.append(openButton, deleteButton); body.append(actions); renderIcons(actions);
      card.append(media, body); list.append(card);
    });
  }
  function mapPoints() {
    return discoveries.filter(row => row.position && row.position.lat != null && row.position.lng != null &&
      Number.isFinite(Number(row.position.lat)) && Number.isFinite(Number(row.position.lng)) &&
      Math.abs(Number(row.position.lat)) <= 90 && Math.abs(Number(row.position.lng)) <= 180);
  }
  function fitDiscoveriesOnMap() {
    if (!map) return;
    map.closePopup();
    const points = mapPoints();
    const bounds = L.latLngBounds([[41.33, 8.53], [43.04, 9.57]]);
    points.forEach(row => bounds.extend([Number(row.position.lat), Number(row.position.lng)]));
    map.fitBounds(bounds, { paddingTopLeft: [28, 70], paddingBottomRight: [28, 45], animate: false });
  }
  function selectMapDiscovery(id) {
    const marker = mapDiscoveryMarkers.get(id);
    if (map && marker) {
      map.setView(marker.getLatLng(), Math.max(map.getZoom(), 13), { animate: false });
      marker.openPopup();
    } else openDiscovery(id);
  }
  function renderMap() {
    const points = mapPoints();
    el('map-count').textContent = points.length + (points.length > 1 ? ' lieux enregistrés' : ' lieu enregistré');
    el('map-empty').hidden = points.length > 0;
    document.querySelector('.map-list-hint').hidden = !points.length;
    const unlocated = discoveries.length - points.length;
    el('map-unlocated').hidden = !unlocated;
    el('map-unlocated').textContent = unlocated + (unlocated > 1 ? ' découvertes sans localisation, à retrouver dans votre herbier.' : ' découverte sans localisation, à retrouver dans votre herbier.');
    const list = el('map-discoveries'); list.replaceChildren();
    points.forEach((row, index) => {
      const item = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.className = 'map-discovery'; button.dataset.discoveryId = row.id;
      button.setAttribute('aria-label', 'Situer ' + row.plant.common_name + ', ' + formatLocation(row.position) + ', ' + formatDate(row.date));
      const number = document.createElement('span'); number.className = 'map-discovery-number'; number.textContent = index + 1; number.setAttribute('aria-hidden', 'true');
      const copy = document.createElement('span'); copy.className = 'map-discovery-copy';
      const name = document.createElement('strong'); name.textContent = row.plant.common_name;
      const location = document.createElement('span'); location.textContent = formatLocation(row.position);
      const date = document.createElement('time'); date.dateTime = row.date; date.textContent = formatDate(row.date);
      copy.append(name, location, date); button.append(number, copy, createIcon('arrow-up-right'));
      button.addEventListener('click', () => selectMapDiscovery(row.id));
      item.append(button); list.append(item);
    });
    renderIcons(list);
    el('map-fit').disabled = !window.L;
    if (!window.L) { el('map-message').textContent = 'La carte nécessite Internet pour charger Leaflet et OpenStreetMap.'; return; }
    el('map-message').textContent = '';
    if (!map) {
      const animateMap = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      map = L.map('map', { scrollWheelZoom: false, zoomControl: false, minZoom: 6, maxZoom: 18, zoomSnap: .25, fadeAnimation: animateMap, zoomAnimation: animateMap, markerZoomAnimation: animateMap }).setView([42.16, 9.08], 8);
      L.control.zoom({ position: 'bottomright', zoomInTitle: 'Zoomer', zoomOutTitle: 'Dézoomer' }).addTo(map);
      window.BulabuleddaMap.addTo(map, message => { el('map-message').textContent = message; });
      markers = L.featureGroup().addTo(map);
    }
    markers.clearLayers(); mapDiscoveryMarkers.clear();
    points.forEach((row, index) => {
      const popup = document.createElement('div');
      if (row.photoUrl) { const image = document.createElement('img'); image.className = 'popup-photo'; image.src = row.photoUrl; image.alt = ''; popup.append(image); }
      const name = document.createElement('div'); name.className = 'popup-title'; name.textContent = row.plant.common_name;
      const date = document.createElement('div'); date.className = 'popup-meta'; date.textContent = formatDate(row.date);
      const location = document.createElement('div'); location.className = 'popup-meta popup-location'; location.append(createIcon('map-pin'), document.createTextNode(formatLocation(row.position))); renderIcons(location);
      popup.append(name, date, location);
      const open = document.createElement('button'); open.type = 'button'; open.className = 'map-popup-open'; open.textContent = 'Voir cette découverte';
      open.addEventListener('click', () => openDiscovery(row.id)); popup.append(open);
      const icon = L.divIcon({ className: 'map-plant-marker', html: '<span class="map-marker-flower" aria-hidden="true">✿</span><span class="map-marker-number">' + (index + 1) + '</span>', iconSize: [46, 46], iconAnchor: [23, 23], popupAnchor: [0, -22] });
      const marker = L.marker([Number(row.position.lat), Number(row.position.lng)], { icon, title: row.plant.common_name, alt: 'Découverte ' + (index + 1) + ' : ' + row.plant.common_name, riseOnHover: true }).bindPopup(popup, { className: 'map-plant-popup', maxWidth: 250 }).addTo(markers);
      marker.on('popupopen', () => {
        list.querySelectorAll('.map-discovery').forEach(button => { if (button.dataset.discoveryId === String(row.id)) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current'); });
      });
      marker.on('popupclose', () => { const button = Array.from(list.querySelectorAll('.map-discovery')).find(button => button.dataset.discoveryId === String(row.id)); if (button) button.removeAttribute('aria-current'); });
      mapDiscoveryMarkers.set(row.id, marker);
    });
    fitDiscoveriesOnMap();
  }
  const authViews = {
    login: ['Le maquis, à vous.', 'Connectez-vous pour retrouver votre herbier sur tous vos appareils.', 'Se connecter', 'log-in'],
    signup: ['Créer votre herbier', 'Créez un compte pour retrouver vos découvertes sur tous vos appareils.', 'Créer mon compte', 'user-plus'],
    'reset-request': ['Mot de passe oublié', 'Indiquez votre adresse e-mail pour recevoir un lien de réinitialisation.', 'Envoyer le lien', 'mail'],
    'reset-password': ['Nouveau mot de passe', 'Choisissez et confirmez votre nouveau mot de passe.', 'Enregistrer le mot de passe', 'key-round']
  };
  const authErrors = {
    invalid_credentials: 'Adresse e-mail ou mot de passe incorrect. Vérifiez vos identifiants ou réinitialisez votre mot de passe.',
    email_exists: 'Un compte existe déjà avec cette adresse e-mail.',
    user_already_exists: 'Un compte existe déjà avec cette adresse e-mail.',
    email_not_confirmed: 'Confirmez votre adresse e-mail avec le lien reçu lors de l’inscription, puis réessayez.',
    email_address_invalid: 'Cette adresse e-mail ne peut pas être utilisée. Vérifiez-la ou essayez une autre adresse.',
    email_address_not_authorized: 'L’envoi d’e-mails à cette adresse est indisponible. Réessayez plus tard.',
    weak_password: 'Ce mot de passe est trop faible. Choisissez-en un plus long avec différents types de caractères.',
    same_password: 'Choisissez un mot de passe différent de votre ancien mot de passe.',
    signup_disabled: 'Les inscriptions sont momentanément indisponibles.',
    email_provider_disabled: 'Les inscriptions par e-mail sont momentanément indisponibles.',
    otp_expired: 'Ce lien a expiré. Demandez un nouveau lien de réinitialisation.',
    session_expired: 'Votre session a expiré. Demandez un nouveau lien de réinitialisation.',
    session_not_found: 'Votre session a expiré. Demandez un nouveau lien de réinitialisation.',
    over_email_send_rate_limit: 'Trop d’e-mails ont été demandés. Attendez quelques minutes avant de réessayer.',
    over_request_rate_limit: 'Trop de tentatives. Attendez quelques minutes avant de réessayer.'
  };
  const authInputs = ['auth-email', 'auth-password', 'auth-password-confirm'];
  const expiredRecovery = 'Ce lien de réinitialisation est expiré ou invalide. Demandez un nouveau lien.';

  function setAuthMessage(message = '', { success = false, field, showLogin = false } = {}) {
    const feedback = el('auth-message');
    feedback.classList.toggle('is-success', success);
    feedback.textContent = message;
    el('auth-message-action').hidden = !showLogin;
    authInputs.forEach(id => {
      const input = el(id);
      if (id === field) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-errormessage', 'auth-message');
      } else {
        input.removeAttribute('aria-invalid');
        input.removeAttribute('aria-errormessage');
      }
    });
    if (field) el(field).focus();
  }

  function showAuthError(error, tab) {
    const { code, name, status, reasons } = error || {};
    if (code === 'user_already_exists' || code === 'email_exists') {
      setAuthMessage(authErrors[code], { showLogin: true });
    } else if (code === 'weak_password' && reasons?.includes('pwned')) {
      setAuthMessage('Ce mot de passe a été retrouvé dans une fuite de données. Choisissez-en un autre.', { field: 'auth-password' });
    } else if (code === 'weak_password' || code === 'same_password') {
      setAuthMessage(authErrors[code], { field: 'auth-password' });
    } else if (code === 'email_address_invalid') {
      setAuthMessage(authErrors[code], { field: 'auth-email' });
    } else if (tab === 'reset-password' && (name === 'AuthSessionMissingError' || ['otp_expired', 'session_expired', 'session_not_found'].includes(code))) {
      clearPasswordRecovery();
      setAuthTab('reset-request');
      setAuthMessage(expiredRecovery);
      el('auth-title').focus();
    } else if (code && Object.hasOwn(authErrors, code)) {
      setAuthMessage(authErrors[code]);
    } else if (status === 429) {
      setAuthMessage(authErrors.over_request_rate_limit);
    } else if (status >= 500) {
      setAuthMessage('Le service de connexion est momentanément indisponible. Réessayez dans quelques instants.');
    } else if (name === 'AuthRetryableFetchError' || code === 'request_timeout' || !navigator.onLine) {
      setAuthMessage('Impossible de joindre le service. Vérifiez votre connexion Internet, puis réessayez.');
    } else {
      setAuthMessage('Cette action n’a pas abouti. Réessayez dans quelques instants.');
    }
  }

  function setPasswordVisible(button, visible) {
    const input = el(button.getAttribute('aria-controls'));
    input.type = visible ? 'text' : 'password';
    const label = visible ? 'Masquer' : 'Afficher';
    const target = input.id === 'auth-password' ? 'le mot de passe' : 'la confirmation du mot de passe';
    button.setAttribute('aria-label', label + ' ' + target);
    setButtonContent(button, label, visible ? 'eye-off' : 'eye');
  }

  function resetAuthPasswords() {
    el('auth-password').value = '';
    el('auth-password-confirm').value = '';
    authDialog.querySelectorAll('[data-password-toggle]').forEach(button => setPasswordVisible(button, false));
  }
  function setAuthTab(tab) {
    if (tab !== authTab) resetAuthPasswords();
    authTab = tab;
    const requestReset = tab === 'reset-request', newPassword = tab === 'reset-password';
    const minimum = newPassword ? 8 : tab === 'signup' ? 6 : 0;
    authDialog.querySelector('.auth-tabs').hidden = requestReset || newPassword || !db;
    el('auth-form').hidden = !db;
    el('auth-close').hidden = newPassword;
    el('auth-email-field').hidden = newPassword; el('auth-email').required = !newPassword;
    el('auth-password-field').hidden = requestReset; el('auth-password').required = !requestReset;
    el('auth-confirm-field').hidden = !newPassword; el('auth-password-confirm').required = newPassword;
    el('auth-password').minLength = minimum;
    el('auth-password').autocomplete = tab === 'login' ? 'current-password' : 'new-password';
    el('auth-password-hint').hidden = !minimum;
    el('auth-password-hint').textContent = minimum ? 'Au moins ' + minimum + ' caractères.' : '';
    if (minimum) el('auth-password').setAttribute('aria-describedby', 'auth-password-hint');
    else el('auth-password').removeAttribute('aria-describedby');
    el('forgot-password').hidden = tab !== 'login' || !db;
    el('back-to-login').hidden = !requestReset;
    el('auth-demo').hidden = newPassword;
    ['login', 'signup'].forEach(key => {
      const selected = key === tab;
      el('tab-' + key).classList.toggle('is-selected', selected);
      el('tab-' + key).setAttribute('aria-pressed', selected);
    });
    const [title, intro, label, icon] = authViews[tab];
    el('auth-title').textContent = title;
    el('auth-intro').textContent = db ? intro : 'La connexion est momentanément indisponible.';
    setButtonContent(el('auth-submit'), label, icon);
    setAuthMessage();
  }

  function beginPasswordRecovery(session) {
    recoveringPassword = true;
    if (session && session.user) user = session.user;
    setAuthTab('reset-password');
    openDialog(authDialog);
  }

  function clearPasswordRecovery() {
    recoveringPassword = false;
    const cleanUrl = new URL(location.href);
    cleanUrl.searchParams.delete('flow');
    cleanUrl.hash = '';
    history.replaceState(null, '', cleanUrl.href);
  }

  function setAuthBusy(busy) {
    authPending = busy;
    const form = el('auth-form'), button = el('auth-submit');
    form.setAttribute('aria-busy', String(busy));
    authInputs.forEach(id => { el(id).readOnly = busy; });
    if (busy && document.activeElement === button) el('auth-title').focus({ preventScroll: true });
    authDialog.querySelectorAll('button').forEach(control => { control.disabled = busy; });
    if (busy) {
      setButtonContent(button, 'Un instant…', 'loader-circle');
      button.querySelector('svg, i').classList.add('icon-spin');
    } else {
      const [, , label, icon] = authViews[authTab];
      setButtonContent(button, label, icon);
    }
  }

  async function submitAuth(event) {
    event.preventDefault();
    if (!db || authPending) return;
    const tab = authTab;
    const emailInput = el('auth-email'), passwordInput = el('auth-password');
    const email = emailInput.value.trim(), password = passwordInput.value;
    setAuthMessage();
    if (tab !== 'reset-password' && (!email || emailInput.validity.typeMismatch)) {
      setAuthMessage(email ? 'Saisissez une adresse e-mail valide.' : 'Saisissez votre adresse e-mail.', { field: 'auth-email' });
      return;
    }
    if (tab !== 'reset-request' && !password) {
      setAuthMessage('Saisissez votre mot de passe.', { field: 'auth-password' });
      return;
    }
    if (tab !== 'reset-request' && password.length < passwordInput.minLength) {
      setAuthMessage('Le mot de passe doit contenir au moins ' + passwordInput.minLength + ' caractères.', { field: 'auth-password' });
      return;
    }
    if (tab === 'reset-password' && password !== el('auth-password-confirm').value) {
      setAuthMessage('Les deux mots de passe doivent être identiques.', { field: 'auth-password-confirm' });
      return;
    }

    setAuthBusy(true);
    try {
      if (tab === 'reset-request') {
        const redirect = new URL(location.origin + location.pathname);
        redirect.searchParams.set('flow', 'recovery');
        const result = await db.auth.resetPasswordForEmail(email, { redirectTo: redirect.href });
        if (result.error) throw result.error;
        setAuthMessage('Si un compte correspond à cette adresse, vous recevrez un lien de réinitialisation. Vérifiez aussi vos courriers indésirables.', { success: true });
        return;
      }
      if (tab === 'reset-password') {
        const { data, error } = await db.auth.getSession();
        if (error && error.name !== 'AuthSessionMissingError') throw error;
        if (!data?.session) {
          clearPasswordRecovery();
          setAuthTab('reset-request');
          setAuthMessage(expiredRecovery);
          el('auth-title').focus();
          return;
        }
        const result = await db.auth.updateUser({ password });
        if (result.error) throw result.error;
        clearPasswordRecovery();
        setAuthTab('login');
        await enterAccount(data.session);
        return;
      }
      const credentials = { email, password };
      const result = tab === 'login' ? await db.auth.signInWithPassword(credentials) : await db.auth.signUp({
        ...credentials, options: { emailRedirectTo: window.location.origin + window.location.pathname }
      });
      if (result.error) throw result.error;
      if (result.data.session) {
        await enterAccount(result.data.session);
      } else if (tab === 'signup') {
        passwordInput.value = '';
        setAuthMessage('Si cette adresse vient d’être inscrite, vous recevrez un e-mail de confirmation. Vous avez déjà un compte ? Connectez-vous pour retrouver votre herbier.', { success: true, showLogin: true });
      } else {
        setAuthMessage('Connexion interrompue. Réessayez.');
      }
    } catch (error) {
      showAuthError(error, tab);
    } finally {
      setAuthBusy(false);
    }
  }
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
    const view = button.dataset.view;
    if (view === 'scanner') openScanner();
    else if (!mode) requestAuth(() => showView(view));
    else {
      if (activeDialog) closeDialog(activeDialog);
      showView(view);
    }
  }));
  document.querySelectorAll('[data-home]').forEach(brand => brand.addEventListener('click', event => { event.preventDefault(); if (activeDialog && activeDialog !== authDialog) closeDialog(activeDialog); showView('scanner'); }));
  document.querySelectorAll('[data-guided]').forEach(button => button.addEventListener('click', openGuidedSearch));
  el('start-guided').addEventListener('click', startGuidedSearch);
  el('guided-scan').addEventListener('click', openScanner);
  el('take-photo').addEventListener('click', startCamera);
  el('stop-camera').addEventListener('click', () => {
    if (scanInProgress || photoPreparationInProgress) return;
    stopCamera();
    photo = null;
    el('preview-area').hidden = true;
    el('photo-preview').removeAttribute('src');
    clearScanError();
    el('take-photo').focus();
  });
  el('native-photo').addEventListener('click', () => el('camera-input').click());
  el('import-photo').addEventListener('click', () => {
    if (!scanInProgress && !photoPreparationInProgress) el('gallery-input').click();
  });
  el('camera-input').addEventListener('change', handlePhoto);
  el('gallery-input').addEventListener('change', handlePhoto);
  el('location-unknown').addEventListener('click', () => updateImportLocation(null, 'unknown'));
  el('location-map').addEventListener('click', openLocationPicker);
  el('location-current').addEventListener('click', async () => {
    const row = current; el('location-current').disabled = true;
    try { const position = await getPosition(); if (row !== current) return; if (position) updateImportLocation(position, 'current'); else el('import-location-status').textContent = 'Position refusée ou indisponible. Le lieu précédent est conservé.'; }
    finally { el('location-current').disabled = false; }
  });
  el('location-picker-cancel').addEventListener('click', () => el('location-picker').close());
  el('location-picker-confirm').addEventListener('click', () => { if (pickedPosition && current === locationTarget) updateImportLocation(pickedPosition, 'map'); el('location-picker').close(); });
  async function captureAndAnalyze() {
    if (scanInProgress || photoPreparationInProgress) return;
    photoPreparationInProgress = true;
    const token = ++scanToken;
    const button = el('identify-live');
    button.disabled = true;
    try {
      const captured = await captureLivePhoto();
      if (token !== scanToken) return;
      photo = captured;
      el('photo-preview').src = photo.dataUrl;
      el('preview-area').hidden = false;
      photoPreparationInProgress = false;
      await analyzePhoto(token);
    } catch (error) { if (token === scanToken) scanError(error.message || 'Capture impossible.'); }
    finally { photoPreparationInProgress = false; button.disabled = false; }
  }
  el('identify-live').addEventListener('click', captureAndAnalyze);
  el('retry-button').addEventListener('click', () => {
    if (cameraStream) {
      photo = null;
      el('preview-area').hidden = true;
      el('photo-preview').removeAttribute('src');
      clearScanError();
      el('identify-live').focus();
    } else if (photo) analyzePhoto();
  });
  el('save-encounter').addEventListener('click', saveEncounter);
  el('discovery-talk').addEventListener('click', talkToSavedDiscovery);
  el('map-fit').addEventListener('click', fitDiscoveriesOnMap);
  el('discovery-delete').addEventListener('click', requestDiscoveryDeletion);
  el('cancel-delete').addEventListener('click', () => { el('delete-confirmation').hidden = true; el('discovery-delete').focus(); });
  el('confirm-delete').addEventListener('click', deleteSelectedDiscovery);
  el('retry-photo-cleanup').addEventListener('click', retryPhotoCleanup);
  el('detail-retry-cleanup').addEventListener('click', retryPhotoCleanup);
  el('exit-encounter').addEventListener('click', () => closeDialog(resultDialog));
  el('encounter-ar').addEventListener('click', async () => {
    try {
      if (encounter3d.isAR) await encounter3d.stopAR();
      else await encounter3d.startAR();
    }
    catch (error) { el('encounter-error').textContent = error.message || 'Ancrage AR indisponible.'; }
  });
  el('replay-speech').addEventListener('click', () => playAnswer(el('guide-text').textContent));
  el('microphone-button').addEventListener('click', toggleMicrophone);
  el('conversation-form').addEventListener('submit', async event => { event.preventDefault(); const input = el('written-question'); const question = input.value; input.value = ''; await askQuestion(question); });
  authDialog.querySelectorAll('[data-auth-view]').forEach(button => button.addEventListener('click', () => {
    setAuthTab(button.dataset.authView);
    if (!button.closest('.auth-tabs')) el('auth-title').focus();
  }));
  authDialog.querySelectorAll('[data-password-toggle]').forEach(button => button.addEventListener('click', () => {
    setPasswordVisible(button, el(button.getAttribute('aria-controls')).type === 'password');
  }));
  el('auth-form').addEventListener('input', () => setAuthMessage());
  el('auth-form').addEventListener('submit', submitAuth);
  el('demo-button').addEventListener('click', enterDemo);
  document.querySelectorAll('[data-account]').forEach(button => button.addEventListener('click', openProfile));
  [authDialog, el('profile-dialog')].forEach(dialog => dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button:enabled, input:enabled, select:enabled')]
      .filter(control => control.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    const edge = event.shiftKey ? first : last;
    const fromTitle = event.shiftKey && event.target.id === 'auth-title';
    if (first && event.target !== edge && !fromTitle) return;
    event.preventDefault();
    if (first) (event.shiftKey ? last : first).focus();
  }));
  el('profile-signout').addEventListener('click', signOutFromProfile);
  el('profile-login').addEventListener('click', () => requestAuth());
  document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => {
    const dialog = button.closest('.dialog-backdrop'); closeDialog(dialog);
  }));
  document.querySelectorAll('.dialog-backdrop').forEach(dialog => dialog.addEventListener('click', event => {
    if (event.target === dialog) closeDialog(dialog);
  }));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !activeDialog) return;
    if (activeDialog !== authDialog || (!el('auth-close').hidden && !authPending)) closeDialog(activeDialog);
  });
  async function init() {
    renderInventory();
    if (!db) return;
    db.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') { beginPasswordRecovery(session); }
      else if (event === 'SIGNED_OUT' && mode === 'account') clearAccountSession();
      else if (event === 'SIGNED_IN' && session) setTimeout(() => enterAccount(session), 0);
    });
    const { data } = await db.auth.getSession();
    if (recoveringPassword) {
      if (data?.session) beginPasswordRecovery(data.session);
      else { clearPasswordRecovery(); setAuthTab('reset-request'); openDialog(authDialog); setAuthMessage(expiredRecovery); }
      return;
    }
    if (initialAuthHash.get('error')) { clearPasswordRecovery(); setAuthTab('reset-request'); openDialog(authDialog); setAuthMessage(expiredRecovery); return; }
    if (data?.session) await enterAccount(data.session);
  }
  renderIcons();
  init();
})();
