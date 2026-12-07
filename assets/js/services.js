export function createServices({ state }) {

  const cfg = window.MAQUIS_CONFIG || {};

  const bucket = 'plant-photos';

  const db = cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;

  async function checkServices() {
    state.voiceReady = false;
    if (!cfg.workerUrl) return;
    try {
      const response = await fetch(cfg.workerUrl.replace(/\/$/, '') + '/health');
      if (response.ok) state.voiceReady = Boolean((await response.json()).voice);
    } catch (_) { /* Le mode vocal local reste disponible. */ }
  }

  async function workerRequest(route, body, multipart) {
    if (!cfg.workerUrl) throw new Error('API de reconnaissance non configurée');
    if (!db || !state.user) throw new Error('Connectez-vous pour utiliser ce service.');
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

  return {
    cfg, db, bucket, checkServices, workerRequest
  };
}
