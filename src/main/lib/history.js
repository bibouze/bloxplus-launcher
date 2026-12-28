// Historique des serveurs rejoints et jeux favoris (CONTRACTS §4.3). Fonctions simples sur les tableaux du store,
// sans effet de bord (main.js enregistre et prévient la page) : faciles à tester.
const MAX_HISTORY = 200;

const keyOf = (e) => `${e.jobId}@${e.joinedAt}`;
const validPlace = (id) => Number.isSafeInteger(id) && id > 0;

// Identifiant de jeu reçu de la page → nombre, ou une erreur claire.
function checkPlaceId(id) {
  const n = Number(id);
  if (!validPlace(n)) throw new Error('Identifiant de jeu invalide.');
  return n;
}

/**
 * Ajoute une visite d'un serveur à `history` (la plus récente d'abord, 200 au plus) ou complète celle qui existe déjà
 * (même jobId et même heure d'arrivée : le suivi en direct et la relecture des logs ne font alors qu'une entrée).
 * entry : { placeId, universeId?, jobId, joinedAt, leftAt?, seconds?, region?, private? } → l'entrée gardée, ou null si elle est invalide.
 */
function record(history, entry) {
  if (!entry || !validPlace(entry.placeId) || typeof entry.jobId !== 'string' || !entry.jobId || !Number.isFinite(entry.joinedAt)) return null;
  const clean = {};
  if (entry.universeId) clean.universeId = Number(entry.universeId);
  if (Number.isFinite(entry.leftAt)) clean.leftAt = entry.leftAt;
  if (Number.isFinite(entry.seconds)) clean.seconds = Math.max(0, Math.round(entry.seconds));
  if (entry.region) clean.region = String(entry.region);
  if (typeof entry.private === 'boolean') clean.private = entry.private;
  const found = history.find((h) => keyOf(h) === keyOf(entry));
  if (found) return Object.assign(found, clean);
  const created = { placeId: entry.placeId, jobId: entry.jobId, joinedAt: entry.joinedAt, seconds: 0, private: false, ...clean };
  history.push(created);
  history.sort((a, b) => b.joinedAt - a.joinedAt);
  if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
  return history.includes(created) ? created : null;
}

// Visites, la plus récente d'abord ; `placeId` limite à un jeu. Chaque entrée reçoit le nom du jeu s'il est connu.
function list(history, byPlace = {}, { placeId } = {}) {
  const only = placeId == null ? null : checkPlaceId(placeId);
  return history
    .filter((h) => only == null || h.placeId === only)
    .map((h) => ({ ...h, name: byPlace[String(h.placeId)]?.name || null }));
}

// Cette arrivée sur `placeId` à l'heure `at` suit-elle le dernier lancement { placeId, private, at } de BloxPlus ?
const launchMatches = (launch, placeId, at) => !!launch && launch.placeId === placeId && at >= launch.at - 60e3;

/**
 * Visites d'une partie relue dans les logs (segments de logs.parseLog). `launch` = dernier lancement de BloxPlus
 * { placeId, private, at } : il dit si le premier serveur de ce jeu, rejoint après le lancement, était privé
 * (les logs de Roblox ne le disent pas).
 */
function entriesFromSegments(segments, launch = null) {
  let usedLaunch = false;
  const out = [];
  for (const g of segments) {
    if (!(g.end > g.start)) continue; // rejoint puis quitté aussitôt : pas une visite
    const fromLaunch = !usedLaunch && launchMatches(launch, g.placeId, g.start);
    if (fromLaunch) usedLaunch = true;
    out.push({
      placeId: g.placeId, universeId: g.universeId || undefined, jobId: g.jobId,
      joinedAt: g.start, leftAt: g.end, seconds: (g.end - g.start) / 1000, private: fromLaunch && !!launch.private,
    });
  }
  return out;
}

// Lien de lancement roblox:// ou roblox-player: → { placeId, private }, ou null si on n'y lit aucun jeu.
// Un lien privé porte linkCode / accessCode (ou RequestPrivateGame dans l'adresse du lanceur).
function parseLaunch(uri) {
  let s = String(uri || '');
  for (let i = 0; i < 2; i++) { try { s = decodeURIComponent(s); } catch { break; } } // placelauncherurl est encodé
  const m = /placeId[=:](\d+)/i.exec(s);
  if (!m || !validPlace(Number(m[1]))) return null;
  return { placeId: Number(m[1]), private: /linkCode|accessCode|RequestPrivateGame/i.test(s) };
}

// ---------- Favoris : [{ placeId, universeId?, addedAt }] ----------

/**
 * Met l'ancien format (liste d'universeId, avant le lot 2) au nouveau. L'identifiant de jeu est repris de
 * playtime.byPlace s'il y est ; sinon l'entrée garde `placeId: null` jusqu'à ce que main.js le retrouve (resolveFavorites).
 * Renvoie true si la liste a changé.
 */
function normalizeFavorites(favorites, byPlace = {}, now = Date.now()) {
  let changed = false;
  const seen = new Set();
  const out = [];
  for (const f of favorites) {
    let e = null;
    if (typeof f === 'number' && Number.isSafeInteger(f) && f > 0) {
      const hit = Object.entries(byPlace).find(([, v]) => v?.universeId === f);
      e = { placeId: hit ? Number(hit[0]) : null, universeId: f, addedAt: now };
      changed = true;
    } else if (f && typeof f === 'object' && (validPlace(f.placeId) || f.universeId)) {
      e = { placeId: validPlace(f.placeId) ? f.placeId : null, ...(f.universeId ? { universeId: Number(f.universeId) } : {}), addedAt: Number(f.addedAt) || now };
      if (e.placeId === f.placeId && e.addedAt === f.addedAt && e.universeId === f.universeId) e = f; // inchangé
      else changed = true;
    } else changed = true; // entrée inutilisable
    if (!e) continue;
    const id = e.placeId ? `p${e.placeId}` : `u${e.universeId}`;
    if (seen.has(id)) { changed = true; continue; }
    seen.add(id);
    out.push(e);
  }
  favorites.splice(0, favorites.length, ...out);
  return changed;
}

// Complète les entrées sans placeId avec { universeId → placeId } (réponse de l'API). Renvoie true si quelque chose a changé.
function fillPlaceIds(favorites, placeByUniverse) {
  let changed = false;
  for (const f of favorites) {
    const p = !f.placeId && f.universeId ? placeByUniverse[f.universeId] : null;
    if (validPlace(p) && !favorites.some((o) => o.placeId === p)) { f.placeId = p; changed = true; }
  }
  return changed;
}

// Favoris utilisables par la page : ceux dont on connaît le placeId, dans l'ordre d'ajout.
const listFavorites = (favorites) => favorites.filter((f) => validPlace(f.placeId)).map((f) => ({ ...f }));

/**
 * Ajoute ou retire un favori. → { on: boolean, entry } (entry : l'entrée ajoutée, sinon null).
 * `known` = universeId déjà connu de ce jeu (playtime.byPlace), évite une requête.
 */
function toggleFavorite(favorites, placeId, known = null, now = Date.now()) {
  const id = checkPlaceId(placeId);
  const i = favorites.findIndex((f) => f.placeId === id);
  if (i >= 0) { favorites.splice(i, 1); return { on: false, entry: null }; }
  const entry = { placeId: id, ...(known ? { universeId: Number(known) } : {}), addedAt: now };
  favorites.push(entry);
  return { on: true, entry };
}

module.exports = { MAX_HISTORY, checkPlaceId, launchMatches, record, list, entriesFromSegments, parseLaunch, normalizeFavorites, fillPlaceIds, listFavorites, toggleFavorite };
