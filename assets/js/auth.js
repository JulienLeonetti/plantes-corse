import { createIcon, el, renderIcons, setButtonContent } from './ui.js';

export const expiredRecovery = 'Ce lien de réinitialisation est expiré ou invalide. Demandez un nouveau lien.';

export function createAuth(app) {
  const { state } = app;
  const { authDialog, views } = app.elements;
  const { db } = app.services;

  let authTab = 'welcome';

  let signingOut = false;

  const authViews = {
    welcome: ['Bulabuledda', 'Choisissez comment continuer.'],
    login: ['Se connecter', 'Retrouvez votre herbier sur tous vos appareils.', 'Se connecter', 'log-in'],
    signup: ['Créer un compte', 'Ton adresse e-mail te servira d’identifiant.', 'Créer mon compte', 'user-plus'],
    'reset-request': ['Mot de passe oublié', 'Indiquez votre adresse e-mail pour recevoir un lien de réinitialisation.', 'Envoyer le lien', 'mail'],
    'reset-password': ['Nouveau mot de passe', 'Choisissez votre nouveau mot de passe.', 'Enregistrer le mot de passe', 'key-round']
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

  const authInputs = ['auth-email', 'auth-password'];

  function requestAuth(next = null) {
    if (state.activeDialog === authDialog) return;
    if (state.activeDialog) app.navigation.closeDialog(state.activeDialog);
    state.authReturnFocus = document.activeElement;
    state.afterAuth = next;
    setAuthTab('welcome');
    app.navigation.openDialog(authDialog);
  }

  function finishAuth() {
    if (state.activeDialog !== authDialog) return;
    const next = state.afterAuth;
    app.navigation.closeDialog(authDialog, true);
    if (next) next();
  }

  function clearAccountSession() {
    state.scanToken++; state.mode = null; state.user = null; state.discoveries = []; state.selectedDiscovery = null;
    if (state.recoveringPassword) clearPasswordRecovery();
    if (state.activeDialog) app.navigation.closeDialog(state.activeDialog, true);
    app.profile.updateAccountButtons();
    app.inventory.renderInventory();
    if (state.discoveryMap?.initialized) app.navigation.renderMap();
    app.navigation.showView('scanner');
    requestAuth();
  }

  async function signOutFromAccount() {
    if (signingOut || state.mode !== 'account' || !db || !state.user) return;
    signingOut = true; el('account-signout').disabled = true; el('account-message').textContent = '';
    const uid = state.user.id;
    try {
      const result = await db.auth.signOut();
      if (result.error) throw result.error;
      if (state.mode === 'account' && state.user && state.user.id === uid) clearAccountSession();
    } catch (error) { el('account-message').textContent = error.message || 'La déconnexion a échoué. Réessayez.'; }
    finally { signingOut = false; el('account-signout').disabled = false; }
  }

  function enterDemo() {
    state.scanToken++; state.mode = 'demo'; state.user = null; state.discoveries = app.inventory.loadDemo();
    app.profile.updateAccountButtons();
    el('inventory-subtitle').textContent = 'Mode démo · découvertes enregistrées sur cet appareil.';
    app.inventory.renderInventory();
    finishAuth();
  }

  async function enterAccount(session) {
    if (state.recoveringPassword) return;
    if (!session || !session.user) return;
    const uid = session.user.id;
    const changed = state.mode !== 'account' || state.user?.id !== uid;
    state.mode = 'account'; state.user = session.user;
    app.profile.updateAccountButtons();
    el('inventory-subtitle').textContent = 'Vos découvertes personnelles, enregistrées dans votre compte.';
    if (changed) {
      state.discoveries = [];
      app.inventory.renderInventory();
      if (!views.carte.hidden) app.navigation.renderMap();
    }
    finishAuth();
    if (changed) {
      await app.services.checkServices();
      if (state.mode === 'account' && state.user?.id === uid) await app.inventory.loadAccountDiscoveries(uid);
    }
  }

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
    button.setAttribute('aria-label', label + ' le mot de passe');
    button.replaceChildren(createIcon(visible ? 'eye-off' : 'eye'));
    renderIcons(button);
  }

  function resetAuthPasswords() {
    el('auth-password').value = '';
    authDialog.querySelectorAll('[data-password-toggle]').forEach(button => setPasswordVisible(button, false));
  }

  function setAuthTab(tab) {
    if (tab !== authTab) resetAuthPasswords();
    authTab = tab;
    const welcome = tab === 'welcome', requestReset = tab === 'reset-request', newPassword = tab === 'reset-password';
    const signup = tab === 'signup';
    const minimum = newPassword ? 8 : signup ? 6 : 0;
    el('auth-welcome').hidden = !welcome;
    el('auth-content').hidden = welcome;
    el('auth-availability').hidden = Boolean(db);
    el('auth-welcome').querySelectorAll('[data-auth-view]').forEach(button => { button.disabled = !db; });
    el('auth-form-footer').hidden = !db || (tab !== 'login' && !signup);
    el('auth-switch-signup').hidden = tab !== 'login';
    el('auth-switch-login').hidden = tab !== 'signup';
    el('auth-form').hidden = welcome || !db;
    el('auth-back').hidden = welcome || newPassword;
    el('auth-close').hidden = welcome || !state.mode || newPassword;
    el('auth-email-field').hidden = newPassword;
    el('auth-email').required = !newPassword;
    el('auth-password-field').hidden = requestReset;
    el('auth-password').required = !requestReset;
    el('auth-password').minLength = minimum;
    el('auth-password').autocomplete = tab === 'login' ? 'current-password' : 'new-password';
    el('auth-password-hint').hidden = !minimum;
    el('auth-password-hint').textContent = minimum ? 'Au moins ' + minimum + ' caractères.' : '';
    if (minimum) el('auth-password').setAttribute('aria-describedby', 'auth-password-hint');
    else el('auth-password').removeAttribute('aria-describedby');
    el('forgot-password').hidden = tab !== 'login' || !db;
    el('back-to-login').hidden = !requestReset;
    const [title, intro, label, icon] = authViews[tab];
    el('auth-title').textContent = title;
    el('auth-intro').textContent = db || welcome ? intro : 'La connexion est momentanément indisponible.';
    if (!welcome) setButtonContent(el('auth-submit'), label, icon);
    setAuthMessage();
  }

  function beginPasswordRecovery(session) {
    state.recoveringPassword = true;
    if (session && session.user) state.user = session.user;
    setAuthTab('reset-password');
    app.navigation.openDialog(authDialog);
  }

  function clearPasswordRecovery() {
    state.recoveringPassword = false;
    const cleanUrl = new URL(location.href);
    cleanUrl.searchParams.delete('flow');
    cleanUrl.hash = '';
    history.replaceState(null, '', cleanUrl.href);
  }

  function setAuthBusy(busy) {
    state.authPending = busy;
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
      if (label) setButtonContent(button, label, icon);
    }
  }

  async function submitAuth(event) {
    event.preventDefault();
    if (!db || state.authPending || authTab === 'welcome') return;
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
        ...credentials,
        options: { emailRedirectTo: window.location.origin + window.location.pathname }
      });
      if (result.error) throw result.error;
      if (result.data.session) {
        await enterAccount(result.data.session);
      } else if (tab === 'signup') {
        setAuthTab('login');
        el('auth-title').focus();
        setAuthMessage('Si cette adresse vient d’être inscrite, vous recevrez un e-mail de confirmation. Vous avez déjà un compte ? Connectez-vous pour retrouver votre herbier.', { success: true });
      } else {
        setAuthMessage('Connexion interrompue. Réessayez.');
      }
    } catch (error) {
      showAuthError(error, tab);
    } finally {
      setAuthBusy(false);
    }
  }

  function bindEvents() {
    authDialog.querySelectorAll('[data-auth-view]').forEach(button => button.addEventListener('click', () => {
      setAuthTab(button.dataset.authView);
      el('auth-title').focus();
    }));
    authDialog.querySelectorAll('[data-password-toggle]').forEach(button => button.addEventListener('click', () => {
      setPasswordVisible(button, el(button.getAttribute('aria-controls')).type === 'password');
    }));
    el('auth-form').addEventListener('input', () => setAuthMessage());
    el('auth-form').addEventListener('submit', submitAuth);
    el('demo-button').addEventListener('click', enterDemo);
  }

  return {
    requestAuth, clearAccountSession, signOutFromAccount, enterAccount, setAuthMessage,
    resetAuthPasswords, setAuthTab, beginPasswordRecovery, clearPasswordRecovery, bindEvents
  };
}
