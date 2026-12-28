// Mise à jour automatique de BloxPlus (CONTRACTS §4.1), sans electron-updater ni autre dépendance.
// 1. check : API GitHub des releases du dépôt → version plus récente (semver) et asset « *Setup*.exe ».
// 2. download : asset téléchargé dans <userData>/update/, vérifié par la taille et le digest sha256 donné par l'API.
// 3. launchInstaller : l'installateur est lancé en silence (/S --updated) ; l'appelant quitte BloxPlus juste après.
// La version portable ne passe jamais par 3 : elle affiche seulement le lien de la release (voir main.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn: nodeSpawn } = require('child_process');
const installer = require('./installer');
const { own } = require('./settings'); // options : propriétés propres seulement (CONTRACTS §5.0)

const REPO = 'bibouze/bloxplus-launcher';
const API = `https://api.github.com/repos/${REPO}/releases`;
const HOSTS = [/^api\.github\.com$/, /^github\.com$/, /^objects\.githubusercontent\.com$/, /^release-assets\.githubusercontent\.com$/];
const CHECK_EVERY_MS = 6 * 3600e3;
const SAFE_NAME = /^[\w. ()-]+\.exe$/i;

// ---------- Versions (semver) ----------

// '1.2.3-beta.4' → { nums: [1,2,3], pre: ['beta', 4] } ; null si la chaîne n'est pas une version.
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v || '').trim());
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : x)) : [] };
}

// <0 si a < b, 0 si égales, >0 si a > b. Une préversion est plus ancienne que sa version finale.
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`Version illisible : ${!x ? a : b}`);
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p - q;
    if (typeof p === 'number') return -1; // identifiant numérique < alphanumérique
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

const isPrerelease = (v) => !!parseVersion(v)?.pre.length;

// ---------- Réseau ----------

// Messages pour le joueur (installer.friendly parle de Roblox, ici c'est GitHub).
function friendly(e) {
  const known = {
    ENOTFOUND: 'Pas de connexion à Internet (GitHub introuvable).',
    EAI_AGAIN: 'Pas de connexion à Internet (GitHub introuvable).',
    ECONNRESET: 'La connexion à GitHub a été coupée.',
    ECONNREFUSED: 'Connexion à GitHub refusée.',
    ETIMEDOUT: 'GitHub ne répond pas (délai dépassé).',
    ENOSPC: "Plus assez d'espace disque pour télécharger la mise à jour.",
    EPERM: "Windows refuse l'accès au dossier de mise à jour (antivirus ?). Réessayez.",
    EBUSY: 'Le fichier de mise à jour est utilisé par un autre programme. Réessayez.',
    EACCES: "Windows refuse l'accès au dossier de mise à jour.",
  };
  const msg = e?.message || '';
  if (/HTTP (403|429)/.test(msg)) return 'GitHub limite les requêtes pour le moment. Réessayez dans une heure.';
  return known[e?.code] || msg || 'Erreur inconnue';
}

const netOptions = (net = {}) => ({ hosts: HOSTS, timeoutMs: 20000, ...net });

async function getJson(url, net) {
  const text = await installer.getText(url, netOptions(net));
  try { return JSON.parse(text); } catch { throw new Error('Réponse illisible de GitHub.'); }
}

// ---------- Vérification ----------

// Asset « *Setup*.exe » d'une release : { name, url, size, sha256|null }, ou null (release sans installateur).
function pickAsset(release) {
  const a = (release.assets || []).find((x) => /setup/i.test(x.name || '') && SAFE_NAME.test(x.name || '') && x.browser_download_url);
  if (!a) return null;
  const d = /^sha256:([0-9a-f]{64})$/i.exec(a.digest || '');
  return { name: a.name, url: a.browser_download_url, size: Number(a.size) || 0, sha256: d ? d[1].toLowerCase() : null };
}

/**
 * Interroge GitHub. Sans `beta`, seules les versions finales comptent ; avec `beta`, on prend la plus haute des
 * 10 dernières releases (préversions comprises).
 * opts : { current, beta, apiUrl, net } (apiUrl / net : essais avec une fausse API)
 * → { current, latest, available, notes, url, asset }
 */
async function check(opts) {
  const { current, beta = false, apiUrl = API, net } = own(opts);
  if (!parseVersion(current)) throw new Error(`Version actuelle illisible : ${current}`);
  let releases;
  try {
    releases = beta ? await getJson(`${apiUrl}?per_page=10`, net) : [await getJson(`${apiUrl}/latest`, net)];
  } catch (e) {
    if (/HTTP 404/.test(e.message)) releases = []; // aucune release publiée
    else throw e;
  }
  const candidates = releases
    .filter((r) => r && !r.draft && parseVersion(r.tag_name) && (beta || (!r.prerelease && !isPrerelease(r.tag_name))))
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name));
  const best = candidates[0];
  const none = { current, latest: current, available: false, notes: '', url: '', asset: null };
  if (!best || compareVersions(best.tag_name, current) <= 0) return none;
  const latest = best.tag_name.replace(/^v/, '');
  const url = typeof best.html_url === 'string' && best.html_url.startsWith(`https://github.com/${REPO}/`) ? best.html_url : `https://github.com/${REPO}/releases`;
  return { current, latest, available: true, notes: String(best.body || '').slice(0, 4000), url, asset: pickAsset(best) };
}

// Le fichier a-t-il la taille et le sha256 annoncés ? (relu depuis le disque : aussi avant de lancer l'installateur)
async function verifyFile(file, asset) {
  if (!asset.sha256) throw new Error("La release ne donne pas d'empreinte SHA-256 : mise à jour refusée.");
  if (fs.statSync(file).size !== asset.size) throw new Error('La mise à jour téléchargée a une taille inattendue : elle est refusée.');
  const h = crypto.createHash('sha256');
  for await (const c of fs.createReadStream(file)) h.update(c);
  if (h.digest('hex') !== asset.sha256) throw new Error("L'empreinte de la mise à jour ne correspond pas : elle est refusée.");
}

/**
 * Télécharge l'installateur dans `dir` (reprend le fichier déjà vérifié s'il est là). Résout avec son chemin.
 * opts : { onProgress({done,total}), net }
 */
async function download(asset, dir, opts) {
  opts = own(opts);
  if (!asset) throw new Error("Cette release n'a pas d'installateur à télécharger.");
  if (!asset.sha256) throw new Error("La release ne donne pas d'empreinte SHA-256 : mise à jour refusée.");
  if (!SAFE_NAME.test(asset.name)) throw new Error("Nom d'installateur refusé.");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset.name);
  try { await verifyFile(file, asset); return file; } catch { /* absent ou incomplet : on télécharge */ }
  const tmp = `${file}.partial`;
  fs.rmSync(tmp, { force: true });
  try {
    let got = 0;
    let last = 0;
    opts.onProgress?.({ done: 0, total: asset.size });
    await installer.downloadTo(asset.url, tmp, (n) => {
      got += n;
      if (Date.now() - last > 150) { last = Date.now(); opts.onProgress?.({ done: got, total: asset.size }); }
    }, { ...netOptions(opts.net), timeoutMs: 60000, algo: 'sha256', maxBytes: asset.size });
    await verifyFile(tmp, asset);
    fs.rmSync(file, { force: true });
    fs.renameSync(tmp, file);
    opts.onProgress?.({ done: asset.size, total: asset.size });
    return file;
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// Supprime de `dir` tout sauf `keep` (nom de fichier) : anciens installateurs et .partial.
function cleanup(dir, keep) {
  try {
    for (const f of fs.readdirSync(dir)) if (f !== keep) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  } catch { /* dossier absent */ }
}

/**
 * Lance l'installateur déjà vérifié, en silence. L'appelant doit quitter BloxPlus juste après : l'installateur
 * remplace les fichiers de l'application. `--force-run` : BloxPlus se relance à la fin de l'installation.
 * asset : obligatoire ; taille et sha256 du fichier sont revérifiés juste avant le lancement (fichier modifié = refusé).
 * opts : { spawn (essais) }
 */
async function launchInstaller(file, asset, opts) {
  opts = own(opts);
  if (!SAFE_NAME.test(path.basename(file))) throw new Error("Nom d'installateur refusé.");
  if (!asset?.sha256 || !Number.isFinite(asset.size)) throw new Error("Installateur non vérifié : mise à jour refusée.");
  await verifyFile(file, asset);
  return new Promise((resolve, reject) => {
    const child = (opts.spawn || nodeSpawn)(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', (e) => reject(new Error(`Impossible de lancer l'installateur : ${e.message}`)));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

module.exports = { REPO, HOSTS, CHECK_EVERY_MS, parseVersion, compareVersions, friendly, check, download, verifyFile, cleanup, launchInstaller };
