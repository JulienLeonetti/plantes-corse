export const audioTopics = Object.freeze({
  histoire: 'Histoire', legende: 'Légende', recette: 'Recette',
  usages: 'Usages', precautions: 'Précautions', habitat: 'Habitat'
});

// Inscrire uniquement les sujets dont le MP3 a été ajouté.
const recordings = new Map([
  ['Helichrysum italicum', { slug: 'helichrysum-italicum', topics: [] }],
  ['Clinopodium nepeta', { slug: 'clinopodium-nepeta', topics: [] }],
  ['Myrtus communis', { slug: 'myrtus-communis', topics: [] }],
  ['Arbutus unedo', { slug: 'arbutus-unedo', topics: [] }]
]);

export async function getPlantAudio(plant, topic, signal) {
  const entry = recordings.get(plant?.scientific_name);
  if (!entry || !Object.hasOwn(audioTopics, topic) || !entry.topics.includes(topic)) return null;
  const url = new URL('../../audio/' + entry.slug + '/' + topic + '.mp3', import.meta.url);
  try {
    const response = await fetch(url, { method: 'HEAD', signal });
    return response.ok && response.headers.get('Content-Type')?.startsWith('audio/') ? url.href : null;
  } catch {
    return null;
  }
}
