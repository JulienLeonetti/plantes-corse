import { el, setButtonContent } from './ui.js';

export function createProfile(app) {
  const { state } = app;
  const { mobileHomeAccount, mobileHomeMenu, mobileHomeMenuToggle } = app.elements;

  function updateAccountButtons() {
    const connected = state.mode === 'account' && Boolean(state.user);
    document.body.classList.toggle('is-guest', !state.mode);
    document.body.classList.toggle('is-connected', connected);
    if (connected) {
      mobileHomeMenu.open = false;
      if (state.authReturnFocus === mobileHomeMenuToggle) state.authReturnFocus = document.querySelector('.mobile-account-link');
    }
    const [label, icon] = connected ? ['Mon compte', 'user-round'] : ['Connexion', 'log-in'];
    document.querySelectorAll('[data-account]').forEach(button => {
      const accountEntry = button === mobileHomeAccount && !connected;
      const buttonLabel = accountEntry ? 'Se connecter' : label;
      setButtonContent(button, buttonLabel, accountEntry ? 'log-in' : icon);
      button.setAttribute('aria-label', connected ? 'Mon compte, connecté' : buttonLabel);
    });
  }

  function openAccount() {
    if (state.mode !== 'account' || !state.user) { app.auth.requestAuth(); return; }
    if (state.deletingDiscovery || state.saveInProgress) return;
    if (state.activeDialog) app.navigation.closeDialog(state.activeDialog);
    state.accountReturnFocus = document.activeElement;
    el('account-name').textContent = state.user.email || '';
    el('account-message').textContent = '';
    app.navigation.openDialog(el('account-dialog'));
  }

  function renderAccountStats() {
    el('account-discoveries').textContent = state.discoveries.length;
    el('account-places').textContent = app.inventory.mapPoints().length;
  }

  function bindAccountEntry() {
    document.querySelectorAll('[data-account]').forEach(button => button.addEventListener('click', openAccount));
  }

  function bindSignOut() {
    el('account-signout').addEventListener('click', app.auth.signOutFromAccount);
  }

  return {
    updateAccountButtons, renderAccountStats, bindAccountEntry, bindSignOut
  };
}
