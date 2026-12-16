import { el, setButtonContent } from './interface.js';

import { audioTopics, getPlantAudio } from './audio-plantes.js';

export function createEncounter(app) {
  const { state } = app;
  const { resultDialog } = app.elements;
  const audio = el('plant-audio');
  const progress = el('audio-progress');
  const topicIcons = { histoire: 'scroll-text', legende: 'book-open', recette: 'cooking-pot', usages: 'hand-heart', precautions: 'shield-alert', habitat: 'map-pin' };
  let encounterModule;
  let audioRequest;

  function showAudioOnly() {
    el('berger-loading').hidden = true;
  }

  function loadEncounterModule() {
    if (!encounterModule) {
      encounterModule = import('./rencontre-3d.js').catch(error => {
        encounterModule = null;
        throw error;
      });
    }
    return encounterModule;
  }

  async function startEncounter3D() {
    const sequence = ++state.encounterSequence;
    el('berger-loading').hidden = false;
    const timeout = setTimeout(() => { if (sequence === state.encounterSequence && !resultDialog.hidden) showAudioOnly(); }, 45000);
    try {
      if (!state.encounter3d) {
        const module = await loadEncounterModule();
        if (sequence !== state.encounterSequence || resultDialog.hidden) return;
        state.encounter3d = module.createEncounter3D({
          container: el('encounter-canvas'), overlay: resultDialog,
          onStatus: () => {
            setButtonContent(el('encounter-ar'), state.encounter3d && state.encounter3d.isAR ? 'Quitter la réalité augmentée' : 'Réalité augmentée', 'box');
          }
        });
      }
      if (sequence !== state.encounterSequence || resultDialog.hidden) return;
      await state.encounter3d.start();
      if (sequence !== state.encounterSequence || resultDialog.hidden) return;
      clearTimeout(timeout);
      el('berger-loading').hidden = true;
      const supported = await state.encounter3d.isARSupported();
      if (sequence === state.encounterSequence && !resultDialog.hidden) el('encounter-ar').hidden = !supported;
    } catch (_) {
      if (sequence === state.encounterSequence && !resultDialog.hidden) showAudioOnly();
    } finally { clearTimeout(timeout); }
  }

  function showResult(row, note, options = {}) {
    state.current = row;
    stopAudio();
    state.encounterKind = options.kind || 'new';
    el('result-photo').hidden = !row.photoUrl;
    if (row.photoUrl) el('result-photo').src = row.photoUrl; else el('result-photo').removeAttribute('src');
    el('result-title').textContent = row.plant.common_name;
    el('result-latin').textContent = row.plant.scientific_name;
    el('result-confidence').textContent = Number.isFinite(row.score) ? 'Confiance : ' + Math.round(row.score * 100) + ' %' : '';
    el('result-confidence').hidden = !Number.isFinite(row.score);
    el('result-date').textContent = row.date ? app.inventory.formatDate(row.date) : '';
    el('result-date').hidden = !row.date || state.encounterKind === 'new';
    el('result-location').textContent = state.encounterKind === 'guided' ? note : app.inventory.formatLocation(row.position);
    const box = el('question-buttons');
    box.replaceChildren();
    Object.entries(audioTopics).forEach(([topic, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.topic = topic;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => selectTopic(row.plant, topic, button));
      box.append(button);
      setButtonContent(button, label, topicIcons[topic]);
    });
    el('recipe-warning').hidden = true;
    app.navigation.openDialog(resultDialog);
    el('encounter-error').textContent = '';
    el('encounter-ar').hidden = true;
    el('save-encounter').disabled = false;
    el('save-encounter').hidden = state.encounterKind !== 'new';
    el('import-location').hidden = state.encounterKind !== 'new' || !state.photo || state.photo.source !== 'upload';
    if (!el('import-location').hidden) app.scanner.updateImportLocation(null, 'unknown');
    setButtonContent(el('save-encounter'), row.lowConfidence
      ? 'Conserver dans mon herbier malgré ' + Math.round(row.score * 100) + ' %'
      : 'Enregistrer la découverte', 'save');
    app.scanner.attachEncounterCamera();
    startEncounter3D();
  }

  function setAudioStatus(message, playing = false, available = audio.hasAttribute('src')) {
    const play = el('audio-play');
    const pause = el('audio-pause');
    const focused = document.activeElement;
    el('audio-status').textContent = message;
    el('audio-controls').hidden = !available;
    play.disabled = !available || playing;
    pause.disabled = !playing;
    if (focused === play && playing) pause.focus();
    if (focused === pause && available && !playing) play.focus();
    el('audio-stop').disabled = !available;
    const speaking = playing && message === 'Le berger parle';
    el('encounter-speech-indicator').classList.toggle('is-speaking', speaking);
    el('question-buttons').classList.toggle('is-speaking', speaking);
    updateProgress();
  }

  function updateProgress() {
    const duration = audio.duration;
    const known = audio.hasAttribute('src') && Number.isFinite(duration) && duration > 0;
    progress.hidden = !known;
    progress.max = known ? duration : 1;
    progress.value = known ? audio.currentTime : 0;
  }

  function stopAudio() {
    audioRequest?.abort();
    audioRequest = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    setAudioStatus('');
  }

  async function selectTopic(plant, topic, button) {
    stopAudio();
    el('question-buttons').querySelectorAll('button').forEach(item => {
      item.classList.toggle('is-selected', item === button);
      item.setAttribute('aria-pressed', String(item === button));
    });
    el('recipe-warning').hidden = topic !== 'recette';
    const request = new AbortController();
    audioRequest = request;
    setAudioStatus('Vérification de l’enregistrement…');
    const url = await getPlantAudio(plant, topic, request.signal);
    if (request.signal.aborted) return;
    if (url) audio.src = url;
    setAudioStatus(url ? 'Audio disponible.' : 'Audio indisponible pour ce sujet.');
  }

  function bindEvents() {
    el('exit-encounter').addEventListener('click', () => app.navigation.closeDialog(resultDialog));
    const ar = el('encounter-ar');
    const stopAR = () => state.encounter3d?.stopAR().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopAR(); });
    window.addEventListener('pagehide', stopAR);
    ar.addEventListener('click', async () => {
      ar.disabled = true;
      try {
        if (state.encounter3d.isAR) await state.encounter3d.stopAR();
        else await state.encounter3d.startAR();
      }
      catch (_) { el('encounter-error').textContent = 'La réalité augmentée est indisponible sur cet appareil.'; }
      finally { ar.disabled = false; }
    });
    el('audio-play').addEventListener('click', async () => {
      const request = audioRequest;
      try {
        const playback = audio.play();
        setAudioStatus('Chargement de l’audio…', true);
        await playback;
      } catch {
        if (request === audioRequest && audio.hasAttribute('src') && !el('audio-pause').disabled) {
          setAudioStatus('Lecture interrompue. Vous pouvez réessayer.');
        }
      }
    });
    el('audio-pause').addEventListener('click', () => audio.pause());
    el('audio-stop').addEventListener('click', () => {
      audio.pause();
      audio.currentTime = 0;
      setAudioStatus('Audio arrêté.');
    });
    audio.addEventListener('durationchange', updateProgress);
    audio.addEventListener('timeupdate', updateProgress);
    audio.addEventListener('playing', () => {
      if (!audio.paused && audio.hasAttribute('src')) setAudioStatus('Le berger parle', true);
    });
    audio.addEventListener('pause', () => {
      if (audio.paused && !audio.ended && !el('audio-pause').disabled) setAudioStatus('Audio en pause.');
    });
    audio.addEventListener('ended', () => {
      if (audio.ended && audio.hasAttribute('src')) setAudioStatus('Lecture terminée.');
    });
    audio.addEventListener('error', () => {
      if (!audio.error || !audio.hasAttribute('src')) return;
      stopAudio();
      setAudioStatus('Audio indisponible pour ce sujet.');
    });
  }

  return {
    loadEncounterModule, showResult, stopAudio, bindEvents
  };
}
