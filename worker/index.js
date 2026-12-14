/* Cloudflare Worker sans dépendance. Configurez les variables et le binding avant la mise en service.
   Secrets : PLANTNET_API_KEY, SUPABASE_URL, SUPABASE_ANON_KEY.
   Variable : ALLOWED_ORIGINS (origines exactes séparées par des virgules).
   Binding Rate Limiting : IDENTIFY_RATE_LIMITER (par exemple 10 requêtes par minute).
   Aucun secret ne doit être copié dans le site statique. */

const json = (body, status = 200, cors = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors }
});

function corsHeaders(origin, env) {
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

async function authenticatedUser(request, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) throw new Error('SUPABASE_NOT_CONFIGURED');
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ')) return null;
  const response = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/auth/v1/user', {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization }
  });
  return response.ok ? response.json() : null;
}

async function identify(request, env, cors, userId) {
  if (!env.PLANTNET_API_KEY) return json({ error: 'Identification temporairement indisponible.' }, 503, cors);
  if (!env.IDENTIFY_RATE_LIMITER) return json({ error: 'Identification temporairement indisponible.' }, 503, cors);
  const { success } = await env.IDENTIFY_RATE_LIMITER.limit({ key: userId });
  if (!success) return json({ error: 'Trop de tentatives. Réessayez dans un instant.' }, 429, cors);
  const maxBodySize = 10_065_536;
  let received = 0;
  let form;
  try {
    if (!request.body) return json({ error: 'Photo manquante.' }, 400, cors);
    const limited = request.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBodySize) throw new Error('PAYLOAD_TOO_LARGE');
        controller.enqueue(chunk);
      }
    }));
    form = await new Response(limited, {
      headers: { 'Content-Type': request.headers.get('Content-Type') || '' }
    }).formData();
  } catch {
    return received > maxBodySize
      ? json({ error: 'Photo trop volumineuse.' }, 413, cors)
      : json({ error: 'Envoi de photo invalide.' }, 400, cors);
  }
  const image = form.get('image');
  if (!(image instanceof File) || !['image/jpeg', 'image/png'].includes(image.type) || image.size === 0 || image.size > 10_000_000) {
    return json({ error: 'Envoyez une photo JPEG ou PNG de 10 Mo maximum.' }, 400, cors);
  }
  const bytes = new Uint8Array(await image.slice(0, 8).arrayBuffer());
  const signature = image.type === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (!signature.every((byte, index) => bytes[index] === byte)) {
    return json({ error: 'Format de photo invalide.' }, 400, cors);
  }
  const outgoing = new FormData();
  outgoing.append('images', image, image.name || 'plante.jpg');
  outgoing.append('organs', 'auto');
  const url = new URL('https://my-api.plantnet.org/v2/identify/all');
  url.searchParams.set('api-key', env.PLANTNET_API_KEY);
  url.searchParams.set('lang', 'fr');
  url.searchParams.set('nb-results', '5');
  // Laisser le rejet de Pl@ntNet actif : aucun paramètre no-reject=true.
  const upstream = await fetch(url, { method: 'POST', body: outgoing });
  if (upstream.status === 404) {
    const details = await upstream.text();
    if (/species not found/i.test(details)) return json({ recognized: false, error: 'Aucune plante détectée' }, 200, cors);
    return json({ error: 'Identification temporairement indisponible.' }, 502, cors);
  }
  if (!upstream.ok) return json({ error: upstream.status === 429 ? 'Trop de demandes. Réessayez plus tard.' : 'Identification temporairement indisponible.' }, upstream.status === 429 ? 429 : 502, cors);
  const data = await upstream.json();
  const first = Array.isArray(data.results) && data.results[0];
  if (!first || !first.species) return json({ recognized: false, error: 'Aucune plante détectée' }, 200, cors);
  const scientificName = String(first.species.scientificNameWithoutAuthor || first.species.scientificName || '').trim();
  if (!scientificName) return json({ recognized: false, error: 'Aucune plante détectée' }, 200, cors);
  return json({ recognized: true, bestMatch: data.bestMatch || scientificName, results: data.results,
    scientificName, commonName: first.species.commonNames && first.species.commonNames[0] || scientificName,
    score: Number(first.score) }, 200, cors);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin, env);
    if (origin && !cors) return json({ error: 'Origine non autorisée.' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors || {} });
    const path = new URL(request.url).pathname;
    if (path === '/health' && request.method === 'GET') return json({ identify: Boolean(env.PLANTNET_API_KEY) }, 200, cors || {});
    if (request.method !== 'POST') return json({ error: 'Méthode non autorisée.' }, 405, cors || {});
    try {
      const user = await authenticatedUser(request, env);
      if (!user || !user.id) return json({ error: 'Session non valide.' }, 401, cors || {});
      if (path === '/identify') return await identify(request, env, cors || {}, user.id);
      return json({ error: 'Route inconnue.' }, 404, cors || {});
    } catch (error) {
      if (error.message === 'SUPABASE_NOT_CONFIGURED') return json({ error: 'Authentification temporairement indisponible.' }, 503, cors || {});
      return json({ error: 'Service temporairement indisponible.' }, 502, cors || {});
    }
  }
};
