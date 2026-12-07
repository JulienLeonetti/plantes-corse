import { el, setButtonContent } from './ui.js';

export const questions = { caracteristiques: 'Caractéristiques', floraison: 'Floraison', recette: 'Recette', toxicite: 'Toxicité', legende: 'Légende' };

export function createEncounter(app) {
  const { state } = app;
  const { resultDialog } = app.elements;

  const questionIcons = { caracteristiques: 'leaf', floraison: 'flower-2', recette: 'utensils', toxicite: 'triangle-alert', legende: 'book-open' };

  let audioPlayer = null;

  let stream = null;

  let chunks = [];

  let encounterModule;

  let conversationHistory = [];

  let conversationPlant = '';

  function showConversationOnly() {
    el('berger-loading').hidden = true;
    el('encounter-mode').textContent = 'Conversation avec le berger';
  }

  function loadEncounterModule() {
    if (!encounterModule) {
      encounterModule = import('./encounter3d.js').catch(error => {
        encounterModule = null;
        throw error;
      });
    }
    return encounterModule;
  }

  async function startEncounter3D() {
    if (!state.scannerOpened) { showConversationOnly(); return; }
    const sequence = ++state.encounterSequence;
    el('berger-loading').hidden = false;
    const timeout = setTimeout(() => { if (sequence === state.encounterSequence && !resultDialog.hidden) showConversationOnly(); }, 45000);
    try {
      if (!state.encounter3d) {
        const module = await loadEncounterModule();
        if (sequence !== state.encounterSequence || resultDialog.hidden) return;
        state.encounter3d = module.createEncounter3D({
          container: el('encounter-canvas'), overlay: resultDialog,
          onStatus: message => {
            el('encounter-mode').textContent = message;
            setButtonContent(el('encounter-ar'), state.encounter3d && state.encounter3d.isAR ? 'Quitter AR' : 'Activer AR', 'box');
          }
        });
      }
      if (sequence !== state.encounterSequence || resultDialog.hidden) return;
      await state.encounter3d.start();
      if (sequence !== state.encounterSequence || resultDialog.hidden) return;
      clearTimeout(timeout);
      el('berger-loading').hidden = true;
      el('encounter-rotation-hint').hidden = false;
      el('encounter-ar').hidden = !await state.encounter3d.isARSupported();
    } catch (_) {
      if (sequence === state.encounterSequence && !resultDialog.hidden) showConversationOnly();
    } finally { clearTimeout(timeout); }
  }

  function showResult(row, note, options = {}) {
    state.current = row;
    state.conversationRun++; state.conversationBusy = false;
    if (conversationPlant !== row.plant.scientific_name) { conversationHistory = []; conversationPlant = row.plant.scientific_name; }
    renderConversationHistory(); el('written-question').value = ''; el('send-question').disabled = false;
    state.encounterKind = options.kind || 'new';
    resultDialog.classList.toggle('has-imported-photo', state.photo && state.photo.source === 'upload');
    el('result-photo').hidden = !row.photoUrl;
    if (row.photoUrl) el('result-photo').src = row.photoUrl; else el('result-photo').removeAttribute('src');
    el('result-title').textContent = row.plant.common_name;
    el('result-latin').textContent = row.plant.scientific_name;
    el('result-summary').textContent = row.plant.summary;
    el('result-date').textContent = row.date ? app.inventory.formatDate(row.date) : '';
    el('result-date').hidden = !row.date || state.encounterKind === 'new';
    el('result-location').textContent = state.encounterKind === 'guided' ? note : app.inventory.formatLocation(row.position) + ' · ' + note;
    el('conversation-error').textContent = ''; el('conversation-question').hidden = true;
    el('voice-status').textContent = row.demo || !state.voiceReady ? 'Voix de démonstration du navigateur' : 'Conversation vocale avec le berger';
    const box = el('question-buttons'); box.replaceChildren();
    const availableQuestions = state.encounterKind === 'guided' ? { caracteristiques: 'Caractéristiques et apparence', floraison: 'Floraison', milieu: 'Dans quel milieu pousse-t-elle ?', lieux: 'Où pousse-t-elle ?' } : questions;
    Object.entries(availableQuestions).forEach(([key, label]) => {
      const button = document.createElement('button'); button.type = 'button'; setButtonContent(button, label, questionIcons[key] || (key === 'lieux' ? 'map-pin' : 'trees'));
      button.addEventListener('click', () => {
        box.querySelectorAll('button').forEach(item => item.classList.remove('is-selected'));
        button.classList.add('is-selected'); askQuestion(label, key);
      }); box.append(button);
    });
    app.navigation.openDialog(resultDialog);
    el('encounter-error').textContent = '';
    el('encounter-mode').textContent = 'Superposition 3D · sans ancrage réel';
    el('encounter-rotation-hint').hidden = true;
    el('encounter-ar').hidden = true;
    el('save-encounter').disabled = false;
    el('save-encounter').hidden = state.encounterKind !== 'new';
    el('guided-scan').hidden = state.encounterKind !== 'guided';
    el('import-location').hidden = state.encounterKind !== 'new' || !state.photo || state.photo.source !== 'upload';
    if (!el('import-location').hidden) app.scanner.updateImportLocation(null, 'unknown');
    setButtonContent(el('save-encounter'), state.photo && state.photo.source === 'upload' ? 'Enregistrer cette photo' : 'Photographier et enregistrer', state.photo && state.photo.source === 'upload' ? 'save' : 'camera');
    const encounterVideo = el('encounter-video');
    encounterVideo.srcObject = state.cameraStream;
    encounterVideo.hidden = !state.cameraStream;
    if (row.photoUrl) el('encounter-still').src = row.photoUrl; else el('encounter-still').removeAttribute('src');
    el('encounter-still').hidden = Boolean(state.cameraStream) || !row.photoUrl;
    if (state.cameraStream) encounterVideo.play().catch(() => {});
    startEncounter3D();
    playAnswer('Bonjour ! Voici ' + row.plant.common_name + '. ' + row.plant.summary);
  }

  function stopSpeech() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (audioPlayer) { audioPlayer.pause(); audioPlayer.src = ''; audioPlayer = null; }
    el('encounter-speech-indicator').classList.remove('is-speaking');
  }

  function browserSpeech(text) {
    el('voice-status').textContent = 'Réponse · voix locale du navigateur';
    if (!('speechSynthesis' in window)) return;
    const speech = new SpeechSynthesisUtterance(text); speech.lang = 'fr-FR'; speech.rate = 0.95;
    speech.onstart = () => el('encounter-speech-indicator').classList.add('is-speaking');
    speech.onend = speech.onerror = () => el('encounter-speech-indicator').classList.remove('is-speaking');
    speechSynthesis.speak(speech);
  }

  async function playAnswer(text) {
    stopSpeech(); el('guide-text').textContent = text;
    if (state.mode !== 'account' || !state.voiceReady) { browserSpeech(text); return; }
    const resultId = state.current && state.current.id;
    try {
      el('voice-status').textContent = 'Préparation de la voix…';
      const response = await app.services.workerRequest('/speak', { text });
      const url = URL.createObjectURL(await response.blob());
      if (resultDialog.hidden || !state.current || state.current.id !== resultId) { URL.revokeObjectURL(url); return; }
      const audio = new Audio(url); audioPlayer = audio;
      audio.onplay = () => { el('voice-status').textContent = 'Réponse · le berger vous répond'; el('encounter-speech-indicator').classList.add('is-speaking'); };
      audio.onended = audio.onerror = () => { el('encounter-speech-indicator').classList.remove('is-speaking'); URL.revokeObjectURL(url); };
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
    if (!state.current || state.conversationBusy) return;
    question = String(question || '').trim().slice(0, 500); if (!question) return;
    const resultId = state.current.id;
    const run = ++state.conversationRun;
    state.conversationBusy = true; el('send-question').disabled = true;
    el('question-buttons').querySelectorAll('button').forEach(button => { button.disabled = true; });
    el('conversation-error').textContent = '';
    try {
      el('voice-status').textContent = 'Traitement · recherche dans les informations du catalogue…';
      let data;
      if (state.current.demo) {
        const topic = key || localTopic(question);
        data = { topic, answer: (state.current.plant.facts && state.current.plant.facts[topic]) || (state.current.plant.questions && state.current.plant.questions[topic]) || 'Je n’ai pas d’information documentée disponible sur ce sujet pour ' + state.current.plant.common_name + '.' };
      } else {
        const response = await app.services.workerRequest('/chat', { question, topic: key, scientificName: state.current.plant.scientific_name, history: conversationHistory.map(item => ({ question: item.question, topic: item.topic })) });
        data = await response.json();
      }
      if (resultDialog.hidden || !state.current || state.current.id !== resultId || run !== state.conversationRun) return;
      conversationHistory.push({ question, topic: data.topic || 'inconnu', answer: data.answer }); conversationHistory = conversationHistory.slice(-6);
      renderConversationHistory(); await playAnswer(data.answer);
    } catch (error) { if (run === state.conversationRun) { el('conversation-error').textContent = error.message; el('voice-status').textContent = 'Erreur · la réponse n’a pas pu être obtenue.'; } }
    finally { if (run === state.conversationRun) { state.conversationBusy = false; el('send-question').disabled = false; el('question-buttons').querySelectorAll('button').forEach(button => { button.disabled = false; }); } }
  }

  async function toggleMicrophone() {
    const button = el('microphone-button');
    if (!state.current || state.current.demo || !state.voiceReady) { el('conversation-error').textContent = 'Conversation IA non configurée. Les questions écrites et la voix de démonstration restent disponibles.'; return; }
    if (state.recorder && state.recorder.state === 'recording') { state.recorder.stop(); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { el('conversation-error').textContent = 'Le microphone nécessite HTTPS et un navigateur compatible.'; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true }); chunks = [];
      state.recorder = new MediaRecorder(stream);
      state.recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      state.recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        button.classList.remove('is-recording'); setButtonContent(button, 'Poser une question', 'mic');
        button.setAttribute('aria-label', 'Poser une question orale');
        if (resultDialog.hidden) return;
        const sound = new Blob(chunks, { type: state.recorder.mimeType || 'audio/webm' }); if (!sound.size) return;
        try {
          el('voice-status').textContent = 'Transcription de votre question…';
          const form = new FormData(); form.append('audio', sound, 'question.' + (sound.type.includes('mp4') ? 'mp4' : 'webm'));
          const data = await (await app.services.workerRequest('/transcribe', form, true)).json();
          el('conversation-question').textContent = 'Vous : ' + data.text; el('conversation-question').hidden = false;
          await askQuestion(data.text);
        } catch (error) { el('conversation-error').textContent = error.message; }
      };
      stopSpeech(); state.recorder.start(); button.classList.add('is-recording'); setButtonContent(button, 'Terminer la question', 'square');
      button.setAttribute('aria-label', 'Terminer la question orale');
      el('voice-status').textContent = 'Écoute · enregistrement de votre question…'; el('conversation-error').textContent = '';
    } catch (_) { el('conversation-error').textContent = 'Accès au microphone refusé ou indisponible.'; }
  }

  function bindEvents() {
    el('exit-encounter').addEventListener('click', () => app.navigation.closeDialog(resultDialog));
    el('encounter-ar').addEventListener('click', async () => {
      try {
        if (state.encounter3d.isAR) await state.encounter3d.stopAR();
        else await state.encounter3d.startAR();
      }
      catch (error) { el('encounter-error').textContent = error.message || 'Ancrage AR indisponible.'; }
    });
    el('replay-speech').addEventListener('click', () => playAnswer(el('guide-text').textContent));
    el('microphone-button').addEventListener('click', toggleMicrophone);
    el('conversation-form').addEventListener('submit', async event => { event.preventDefault(); const input = el('written-question'); const question = input.value; input.value = ''; await askQuestion(question); });
  }

  return {
    loadEncounterModule, showResult, stopSpeech, bindEvents
  };
}
