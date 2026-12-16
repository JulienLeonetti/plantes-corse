import { el } from './interface.js';

export function createProfile(app) {
  const { state } = app;

  function updateAccountButtons() {
    const connected = state.mode === 'account' && Boolean(state.user);
    document.body.classList.toggle('is-guest', !state.mode);
    document.body.classList.toggle('is-connected', connected);
    el('top-menu-profile').setAttribute('aria-label', connected ? 'Mon profil, connecté' : 'Mon profil');
    el('top-menu-signout').hidden = !connected;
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
    el('top-menu-signout').addEventListener('click', () => {
      if (state.mode !== 'account' || !state.user) return;
      openAccount();
      app.auth.signOutFromAccount();
    });
  }

  return {
    updateAccountButtons, renderAccountStats, bindAccountEntry, bindSignOut
  };
}
