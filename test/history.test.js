// Historique des serveurs et favoris (lib/history) : fonctions pures sur des tableaux.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const h = require('../src/main/lib/history');
const { JsonStore } = require('../src/main/lib/store');

const J = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

test('record : crée, complète la même visite (jobId + heure), refuse une entrée invalide', () => {
  const hist = [];
  const e = h.record(hist, { placeId: 10, jobId: J(1), joinedAt: 1000, universeId: '77' });
  assert.deepStrictEqual(e, { placeId: 10, jobId: J(1), joinedAt: 1000, seconds: 0, private: false, universeId: 77 });
  const f = h.record(hist, { placeId: 10, jobId: J(1), joinedAt: 1000, leftAt: 61000, seconds: 59.6, region: 'FR', private: true });
  assert.strictEqual(hist.length, 1);
  assert.strictEqual(f, hist[0]);
  assert.strictEqual(f.seconds, 60);
  assert.strictEqual(f.private, true);
  h.record(hist, { placeId: 10, jobId: J(1), joinedAt: 2000 }); // même serveur, autre arrivée : autre visite
  assert.strictEqual(hist.length, 2);
  assert.strictEqual(hist[0].joinedAt, 2000); // plus récente d'abord
  for (const bad of [null, {}, { placeId: 0, jobId: J(2), joinedAt: 1 }, { placeId: '10', jobId: J(2), joinedAt: 1 },
    { placeId: 10, jobId: '', joinedAt: 1 }, { placeId: 10, jobId: J(2), joinedAt: NaN }, { placeId: 1.5, jobId: J(2), joinedAt: 1 }]) {
    assert.strictEqual(h.record(hist, bad), null);
  }
  assert.strictEqual(hist.length, 2);
});

test('record : plafond de 200, la plus ancienne sort ; une visite trop ancienne → null', () => {
  const hist = [];
  for (let i = 1; i <= 201; i++) h.record(hist, { placeId: 1, jobId: J(i), joinedAt: i });
  assert.strictEqual(hist.length, h.MAX_HISTORY);
  assert.strictEqual(hist.length, 200);
  assert.strictEqual(hist[0].joinedAt, 201);
  assert.strictEqual(hist.at(-1).joinedAt, 2);
  assert.strictEqual(h.record(hist, { placeId: 1, jobId: J(999), joinedAt: 0 }), null);
  assert.strictEqual(hist.length, 200);
});

test('list : nom du jeu, filtre par placeId, placeId invalide refusé, copie indépendante', () => {
  const hist = [];
  h.record(hist, { placeId: 10, jobId: J(1), joinedAt: 1 });
  h.record(hist, { placeId: 20, jobId: J(2), joinedAt: 2 });
  const byPlace = { 10: { name: 'Jeu dix' } };
  const all = h.list(hist, byPlace);
  assert.deepStrictEqual(all.map((x) => [x.placeId, x.name]), [[20, null], [10, 'Jeu dix']]);
  assert.deepStrictEqual(h.list(hist, byPlace, { placeId: '10' }).map((x) => x.placeId), [10]);
  for (const bad of ['abc', -1, 0, '1e400', {}]) assert.throws(() => h.list(hist, byPlace, { placeId: bad }), /Identifiant de jeu invalide/);
  all[0].name = 'x';
  assert.strictEqual('name' in hist[0], false);
});

test('favoris : toggle ajoute puis retire, listFavorites ne rend que les placeId valides', () => {
  const favs = [];
  const a = h.toggleFavorite(favs, '42', 9, 1234);
  assert.deepStrictEqual(a, { on: true, entry: { placeId: 42, universeId: 9, addedAt: 1234 } });
  h.toggleFavorite(favs, 43, null, 1);
  favs.push({ placeId: null, universeId: 5, addedAt: 1 });
  assert.deepStrictEqual(h.listFavorites(favs).map((f) => f.placeId), [42, 43]);
  assert.deepStrictEqual(h.toggleFavorite(favs, 42), { on: false, entry: null });
  assert.deepStrictEqual(h.listFavorites(favs).map((f) => f.placeId), [43]);
  assert.throws(() => h.toggleFavorite(favs, 'x'), /Identifiant de jeu invalide/);
  assert.throws(() => h.toggleFavorite(favs, -3), /Identifiant de jeu invalide/);
});

test('favoris abîmés : ancien format converti, entrées inutilisables et doublons écartés', () => {
  const favs = [555, 666, null, 'abc', {}, { placeId: -1 }, { placeId: 42, addedAt: 5 }, { placeId: 42, addedAt: 6 }, 555, [1]];
  const changed = h.normalizeFavorites(favs, { 100: { universeId: 555 } }, 99);
  assert.strictEqual(changed, true);
  assert.deepStrictEqual(favs, [
    { placeId: 100, universeId: 555, addedAt: 99 },
    { placeId: null, universeId: 666, addedAt: 99 },
    { placeId: 42, addedAt: 5 },
  ]);
  assert.strictEqual(h.normalizeFavorites(favs, {}, 99), false); // déjà propre : rien ne change
  assert.strictEqual(h.fillPlaceIds(favs, { 666: 200 }), true);
  assert.strictEqual(favs[1].placeId, 200);
  assert.strictEqual(h.fillPlaceIds(favs, { 666: 300 }), false);
});

test('fichier abîmé : JSON illisible → historique et favoris vides par défaut', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bp-hist-')), 'data.json');
  fs.writeFileSync(f, '{"history":[{"placeId":1,');
  const s = new JsonStore(f, { history: [], favorites: [] });
  assert.deepStrictEqual(s.data, { history: [], favorites: [] });
  assert.ok(h.record(s.data.history, { placeId: 1, jobId: J(1), joinedAt: 1 }));
});

test('parseLaunch : jeu public, lien privé, lien sans jeu', () => {
  assert.deepStrictEqual(h.parseLaunch('roblox://placeId=123'), { placeId: 123, private: false });
  assert.deepStrictEqual(h.parseLaunch('roblox://placeId=123&linkCode=abc'), { placeId: 123, private: true });
  const enc = 'roblox-player:1+placelauncherurl:' + encodeURIComponent('https://x/Game/PlaceLauncher.ashx?request=RequestPrivateGame&placeId=77');
  assert.deepStrictEqual(h.parseLaunch(enc), { placeId: 77, private: true });
  assert.strictEqual(h.parseLaunch('roblox://experiences/start'), null);
  assert.strictEqual(h.parseLaunch('roblox://placeId=0'), null);
  assert.strictEqual(h.parseLaunch(undefined), null);
});
