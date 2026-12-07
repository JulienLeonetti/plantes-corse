import { createServices } from './services.js';
import { createNavigation } from './navigation.js';
import { createAuth, expiredRecovery } from './auth.js';
import { createProfile } from './profile.js';
import { createScanner } from './scanner.js';
import { createInventory } from './inventory.js';
import { createEncounter } from './encounter.js';
import { el, renderIcons } from './ui.js';

const views = { scanner: el('view-scanner'), plantes: el('view-plantes'), carte: el('view-carte') };
const scanDialog = el('scan-dialog');
const resultDialog = el('result-dialog');
const authDialog = el('auth-dialog');
const captureDialog = scanDialog.querySelector('.capture-dialog');
const mobileHomeMenu = el('mobile-home-menu');
const mobileHomeMenuToggle = mobileHomeMenu.querySelector('summary');
const mobileHomeAccount = el('mobile-home-account');
const guidedDialog = el('guided-dialog');
const guidedToggle = el('guided-toggle');
const guidedOptions = el('guided-options');
const initialAuthHash = new URLSearchParams(location.hash.slice(1));
const elements = {
  views, scanDialog, resultDialog, authDialog, captureDialog, mobileHomeMenu,
  mobileHomeMenuToggle, mobileHomeAccount, guidedDialog, guidedToggle, guidedOptions
};

const state = {
  mode: null,
  user: null,
  discoveries: [],
  photo: null,
  current: null,
  activeDialog: null,
  discoveryMap: undefined,
  recorder: null,
  scannerOpened: false,
  scanToken: 0,
  voiceReady: false,
  cameraStream: null,
  scannerReturnFocus: null,
  encounter3d: null,
  encounterSequence: 0,
  saveInProgress: false,
  selectedDiscovery: null,
  discoveryReturnFocus: null,
  encounterKind: 'new',
  accountReturnFocus: null,
  deletingDiscovery: false,
  authPending: false,
  authReturnFocus: null,
  afterAuth: null,
  recoveringPassword: initialAuthHash.get('type') === 'recovery' || new URL(location.href).searchParams.get('flow') === 'recovery',
  guidedReturnFocus: null,
  conversationRun: 0,
  conversationBusy: false,
};
const app = { elements, state };
app.services = createServices(app);
app.navigation = createNavigation(app);
app.auth = createAuth(app);
app.profile = createProfile(app);
app.scanner = createScanner(app);
app.inventory = createInventory(app);
app.encounter = createEncounter(app);
window.identifierPlante = app.scanner.identifierPlante;

app.navigation.bindMenu();
app.navigation.bindPullToRefreshGuard();
app.inventory.bindGuidedSearch();
app.scanner.bindEvents();
app.inventory.bindDiscoveries();
app.encounter.bindEvents();
app.auth.bindEvents();
app.profile.bindAccountEntry();
app.navigation.bindDialogFocus();
app.profile.bindSignOut();
app.navigation.bindDialogClosing();

async function init() {
  let session;
  try {
    app.inventory.renderInventory();
    if (app.services.db) {
      app.services.db.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') { app.auth.beginPasswordRecovery(session); }
        else if (event === 'SIGNED_OUT' && state.mode === 'account') app.auth.clearAccountSession();
        else if (event === 'SIGNED_IN' && session) setTimeout(() => app.auth.enterAccount(session), 0);
      });
      const { data } = await app.services.db.auth.getSession().catch(() => ({ data: null }));
      session = data?.session;
    }
    if (state.recoveringPassword || initialAuthHash.get('error')) {
      if (state.recoveringPassword && session?.user) {
        app.auth.beginPasswordRecovery(session);
        return;
      }
      app.auth.clearPasswordRecovery();
      if (app.services.db) {
        app.auth.setAuthTab('reset-request');
        app.navigation.openDialog(authDialog);
        app.auth.setAuthMessage(expiredRecovery);
        return;
      }
    }
    if (!session?.user && !state.mode) app.auth.requestAuth();
  } finally {
    document.body.classList.remove('is-starting');
  }
  if (session?.user) await app.auth.enterAccount(session);
}

renderIcons();
init();
