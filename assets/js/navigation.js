import { createIcon, el, renderIcons } from './ui.js';

export function createNavigation(app) {
  const { state } = app;
  const { authDialog, guidedDialog, topMenu, topMenuToggle, resultDialog, scanDialog, views } = app.elements;

  function showView(name) {
    if (name === 'scanner') topMenu.querySelector('[data-home]').setAttribute('aria-current', 'page');
    else topMenu.querySelector('[data-home]').removeAttribute('aria-current');
    Object.entries(views).forEach(([key, view]) => { view.hidden = key !== name; });
    document.body.classList.toggle('is-home', name === 'scanner');
    document.body.classList.toggle('is-map', name === 'carte');
    document.querySelectorAll('.bottom-nav button, .home-navigation [data-view]').forEach(button => {
      const active = button.dataset.view === name;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    const navigation = document.querySelector('.bottom-nav');
    const navigationButtons = Array.from(navigation.querySelectorAll('button'));
    const activeIndex = navigationButtons.findIndex(button => button.dataset.view === name);
    if (activeIndex !== -1) navigation.style.setProperty('--nav-active', ((activeIndex + 0.5) / navigationButtons.length * 100) + '%');
    if (name === 'plantes') app.inventory.renderInventory();
    if (name === 'carte') renderMap();
    if (state.mode === 'account' && (name === 'plantes' || name === 'carte')) app.inventory.refreshPhotos(name);
    window.scrollTo(0, 0);
  }

  const discoveryDialog = el('discovery-dialog');
  const discoveryBackground = document.querySelectorAll('.app-shell, .bottom-nav');

  function openDialog(dialog) {
    closeTopMenu();
    if (state.activeDialog && state.activeDialog !== dialog) {
      const transferCamera = state.activeDialog === scanDialog && dialog === resultDialog &&
        state.photo?.source === 'camera' && Boolean(state.cameraStream);
      closeDialog(state.activeDialog, true, { transferCamera });
    }
    state.activeDialog = dialog; dialog.hidden = false; document.body.style.overflow = 'hidden';
    document.body.classList.toggle('is-immersive', dialog === scanDialog || dialog === resultDialog);
    document.body.classList.toggle('is-scanning', dialog === scanDialog);
    if (dialog === discoveryDialog) {
      discoveryBackground.forEach(element => { element.inert = true; });
      dialog.querySelector('.discovery-content').scrollTop = 0;
    }
    const first = dialog === authDialog ? el('auth-title') : dialog === scanDialog
      ? topMenuToggle
      : dialog.querySelector('button');
    if (first) first.focus();
  }

  function closeDialog(dialog, force = false, { transferCamera = false } = {}) {
    if (!force && ((dialog === discoveryDialog && state.deletingDiscovery) ||
      (dialog === authDialog && (!state.mode || state.recoveringPassword || state.authPending)) ||
      (dialog === resultDialog && state.saveInProgress))) return;
    if (dialog === scanDialog) {
      state.scanToken++;
      if (transferCamera) app.scanner.detachScannerCamera();
      else app.scanner.stopCamera();
    }
    if (dialog === resultDialog) {
      state.encounterSequence++;
      if (state.encounter3d) state.encounter3d.stop();
      app.scanner.stopCamera(); app.encounter.stopAudio();
      state.current = null;
    }
    dialog.hidden = true; if (state.activeDialog === dialog) state.activeDialog = null;
    document.body.style.overflow = '';
    document.body.classList.remove('is-immersive');
    document.body.classList.remove('is-scanning');
    if (dialog === scanDialog) {
      if (state.scannerReturnFocus?.getClientRects().length) state.scannerReturnFocus.focus();
      state.scannerReturnFocus = null;
    }
    if (dialog === authDialog) {
      state.afterAuth = null;
      app.auth.resetAuthPasswords();
      if (state.authReturnFocus?.isConnected) state.authReturnFocus.focus();
      state.authReturnFocus = null;
    }
    if (dialog === el('account-dialog')) {
      if (state.accountReturnFocus && state.accountReturnFocus.isConnected) state.accountReturnFocus.focus();
      state.accountReturnFocus = null;
    }
    if (dialog === guidedDialog) {
      if (state.guidedReturnFocus?.getClientRects().length) state.guidedReturnFocus.focus();
      state.guidedReturnFocus = null;
    }
    if (dialog === discoveryDialog) {
      discoveryBackground.forEach(element => { element.inert = false; });
      const target = state.discoveryReturnFocus && state.discoveryReturnFocus.isConnected ? state.discoveryReturnFocus :
        el('inventory-list').querySelector('.plant-card-open') || document.querySelector('.inventory-toolbar [data-view="scanner"]');
      if (target) target.focus();
      state.discoveryReturnFocus = null;
    }
  }

  function renderMap() {
    const message = el('map-message');
    if (!window.L) {
      message.textContent = 'La carte est momentanément indisponible.';
      return;
    }
    state.discoveryMap ??= window.BulabuleddaMap.createDiscoveryMap({
      view: views.carte, message, getPoints: app.inventory.mapPoints,
      formatDate: app.inventory.formatDate, formatLocation: app.inventory.formatLocation, createIcon, renderIcons, openDiscovery: app.inventory.openDiscovery
    });
    state.discoveryMap.render();
  }

  function bindPullToRefreshGuard() {
    if (!navigator.maxTouchPoints) return;
    let start = null;

    document.addEventListener('touchstart', event => {
      start = null;
      if (event.touches.length !== 1 || window.scrollY > 0) return;
      const { target } = event;
      if (!(target instanceof Element) || target.closest('.leaflet-touch-drag, .encounter-canvas')) return;
      for (let element = target; element && element !== document.body; element = element.parentElement) {
        if (element.scrollTop > 0 && /^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)) return;
      }
      const { identifier, clientX, clientY } = event.touches[0];
      start = { identifier, clientX, clientY };
    }, { capture: true, passive: true });

    // Safari can refresh the page even when CSS disables overscroll.
    document.addEventListener('touchmove', event => {
      if (!start || event.touches.length !== 1 || window.scrollY > 0) return;
      const touch = event.touches[0];
      if (touch.identifier !== start.identifier || !event.cancelable) return;
      if (touch.clientY - start.clientY > Math.abs(touch.clientX - start.clientX)) event.preventDefault();
    }, { passive: false });
  }

  const topMenuPanel = el('top-menu-panel');
  const topMenuBackdrop = el('top-menu-backdrop');
  let inertMenuBackground = [];

  function openTopMenu() {
    inertMenuBackground = [...document.querySelectorAll('.app-shell > main, .home-navigation, .bottom-nav, #scan-dialog')]
      .filter(element => !element.inert);
    inertMenuBackground.forEach(element => { element.inert = true; });
    topMenu.setAttribute('role', 'dialog');
    topMenu.setAttribute('aria-modal', 'true');
    topMenu.setAttribute('aria-label', 'Menu de navigation');
    document.body.classList.add('top-menu-open');
    topMenuPanel.hidden = topMenuBackdrop.hidden = false;
    topMenuToggle.setAttribute('aria-expanded', 'true');
    topMenuToggle.setAttribute('aria-label', 'Fermer le menu');
    topMenuPanel.querySelector('button').focus({ preventScroll: true });
  }

  function closeTopMenu() {
    if (topMenuPanel.hidden) return;
    topMenuPanel.hidden = topMenuBackdrop.hidden = true;
    inertMenuBackground.forEach(element => { element.inert = false; });
    inertMenuBackground = [];
    topMenu.removeAttribute('role');
    topMenu.removeAttribute('aria-modal');
    topMenu.removeAttribute('aria-label');
    document.body.classList.remove('top-menu-open');
    topMenuToggle.setAttribute('aria-expanded', 'false');
    topMenuToggle.setAttribute('aria-label', 'Ouvrir le menu');
    topMenuToggle.focus({ preventScroll: true });
  }

  function bindMenu() {
    topMenuToggle.addEventListener('click', () => {
      if (topMenuPanel.hidden) openTopMenu();
      else closeTopMenu();
    });
    topMenuBackdrop.addEventListener('click', closeTopMenu);
    topMenuPanel.addEventListener('click', event => {
      if (event.target.closest('button')) closeTopMenu();
    }, true);
    topMenu.addEventListener('keydown', event => {
      if (event.key !== 'Tab' || topMenuPanel.hidden) return;
      const controls = [...topMenu.querySelectorAll('button:enabled, summary, a[href]')]
        .filter(control => control.getClientRects().length &&
          (!control.closest('details:not([open])') || control.matches('summary')));
      const first = controls[0], last = controls.at(-1);
      if (event.target !== (event.shiftKey ? first : last)) return;
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    });
    document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
      const view = button.dataset.view;
      if (view === 'scanner') app.scanner.openScanner();
      else if (!state.mode) app.auth.requestAuth(() => showView(view));
      else {
        if (state.activeDialog) closeDialog(state.activeDialog);
        showView(view);
      }
    }));
    document.querySelectorAll('[data-home]').forEach(brand => brand.addEventListener('click', event => { event.preventDefault(); if (state.activeDialog && state.activeDialog !== authDialog) closeDialog(state.activeDialog); showView('scanner'); }));
  }

  function bindDialogFocus() {
    [authDialog, el('account-dialog'), guidedDialog, discoveryDialog, resultDialog].forEach(dialog => dialog.addEventListener('keydown', event => {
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
  }

  function bindDialogClosing() {
    document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => {
      const dialog = button.closest('.dialog-backdrop'); closeDialog(dialog);
    }));
    document.querySelectorAll('.dialog-backdrop').forEach(dialog => dialog.addEventListener('click', event => {
      if (event.target === dialog) closeDialog(dialog);
    }));
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!topMenuPanel.hidden) {
        closeTopMenu();
        return;
      }
      if (state.activeDialog) closeDialog(state.activeDialog);
    });
  }

  return {
    showView, openDialog, closeDialog, renderMap, bindMenu, bindPullToRefreshGuard, bindDialogFocus, bindDialogClosing
  };
}
