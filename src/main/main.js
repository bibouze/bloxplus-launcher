// BloxPlus Launcher — processus principal.
const { app, BrowserWindow, ipcMain, shell, Notification, nativeTheme, screen, Tray, Menu, nativeImage } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const ROOT = path.join(__dirname, '..', '..'); // racine du dépôt (assets, presets, captures)
const { spawn } = require('child_process');

const { JsonStore } = require('./lib/store');
const { findPlayerVersionDir, versionRoots, bloxplusVersions, logsDir } = require('./lib/paths');
const installer = require('./lib/installer');
const fflags = require('./lib/fflags');
const gamesettings = require('./lib/gamesettings');
const mods = require('./lib/mods');
const shaders = require('./lib/shaders');
const updater = require('./lib/updater');
const history = require('./lib/history');
const optimizer = require('./lib/optimizer');
const protocol = require('./lib/protocol');
const api = require('./lib/api');
const { Tracker, levelFromXp } = require('./lib/tracker');
const logs = require('./lib/logs');
const { pidsOf, spawnDetached } = require('./lib/system');

const settings = require('./lib/settings');
const platform = require('./lib/platform');

const DEFAULTS = {
  fflags: {},
  fflagsImported: false,
  preset: null,
  hardware: null,
  launch: { multiInstance: false, applyMods: true, highPriority: false, playMode: 'leger', fpsLimit: 'auto' }, // fpsLimit : optimizer.FPS_LIMITS
  pendingSince: null, // mode léger : début de la partie en cours pendant que BloxPlus est fermé (ms)
  countedLogs: [], // logs Roblox dont le temps a déjà été ajouté (évite les doublons)
  logsImported: {}, // logs Roblox déjà lus pour les jeux récents : nom → date de modification
  shaders: { enabled: false, preset: '1-naturel' },
  overlay: { enabled: false },
  notify: { friends: true, serverRegion: false, adminInServer: true },
  profile: { userId: null, username: null, displayName: null },
  favorites: [], // [{ placeId, universeId?, addedAt }] (CONTRACTS §4.3) ; placeId null = à retrouver (ancien format)
  history: [], // serveurs rejoints, du plus récent au plus ancien (200 au plus, lib/history.js)
  lastLaunch: null, // dernier lien de lancement { placeId, private, at } : sert à repérer un serveur privé
  friendSeen: {},
  adminWatch: { ids: [] },
  playtime: { totalSeconds: 0, xp: 0, byDay: {}, byPlace: {} },
  accent: '#7c5cff',
  language: null, // fr | en | es | zh-CN (CONTRACTS §4.6) ; null = langue du système, choisie par la page
  appearance: { theme: 'system' }, // system | dark | light (CONTRACTS §5.4)
  notifications: { updates: true, errors: true, friends: true }, // notifications système (CONTRACTS §5.3)
  protocolEnabled: true,
  roblox: { latest: null },
  protocolBackup: {},
  update: { auto: true, beta: false, lastCheck: 0 }, // auto : vérifie et télécharge seul ; beta : accepte les préversions
};

const CAPTURE = process.argv.includes('--capture');
const userData = app.getPath('userData');
const store = new JsonStore(path.join(userData, 'config.json'), DEFAULTS);
const modsDir = path.join(userData, 'mods');
const reshadeStore = path.join(userData, 'reshade');
// Plateforme (CONTRACTS §5.1, D16) : Windows inchangé ; ailleurs, les fonctions propres à Windows sont refusées.
const PLATFORM = platform.info();
const CAPS = platform.capabilities(PLATFORM);
const robloxOs = platform.adapter(PLATFORM);
const robloxRunning = () => robloxOs.isRobloxRunning();
function need(cap) {
  if (!CAPS[cap].ok) throw new Error(`Fonction non disponible sur ${PLATFORM.name}.`);
}

const presetsDir = app.isPackaged
  ? path.join(process.resourcesPath, 'presets', 'reshade')
  : path.join(ROOT, 'presets', 'reshade');

let mainWindow = null;
let overlayWindow = null;
let tray = null;
let playHidden = false; // fenêtre détruite exprès pendant le jeu : ne pas quitter
let overlayTimer = null;
let mutexHolder = null;
const tracker = new Tracker(store);

// ---------- Lancement de Roblox ----------

function prepareVersion(v, warnings) {
  fflags.writeToVersion(v.dir, store.data.fflags);
  try {
    if (store.data.launch.applyMods) mods.apply(v.dir, modsDir);
    else mods.restore(v.dir);
  } catch (e) { warnings.push(`Mods : ${e.message}`); }
  try {
    const r = shaders.apply(v.dir, reshadeStore, presetsDir, store.data.shaders);
    if (r === 'missing') {
      installShaders().then(() => applyShadersIfIdle()).catch(() => { /* signalé par shaders:progress */ });
      warnings.push('Shaders : téléchargement de ReShade en cours, ils seront actifs au prochain lancement.');
    }
  } catch (e) { warnings.push(`Shaders : ${e.message}`); }
}

// ReShade et les shaders sont téléchargés une seule fois (promesse partagée), avec l'avancement en direct.
let shaderInstall = null;
function installShaders() {
  if (!shaderInstall) {
    shaderInstall = shaders.install(reshadeStore, { onProgress: (p) => send('shaders:progress', p) }).finally(() => { shaderInstall = null; });
  }
  return shaderInstall;
}

// Fin du téléchargement : on installe dans la version de Roblox si elle n'est pas ouverte (sinon au prochain lancement).
async function applyShadersIfIdle() {
  const v = currentVersion();
  if (!v || !store.data.shaders.enabled || (await robloxRunning())) return;
  try { shaders.apply(v.dir, reshadeStore, presetsDir, store.data.shaders); } catch { /* retenté au lancement */ }
}

// Garde le mutex de Roblox pour autoriser plusieurs fenêtres.
function ensureMultiInstanceMutex() {
  if (mutexHolder && mutexHolder.exitCode === null) return;
  const script = `$m = New-Object System.Threading.Mutex($false, 'ROBLOX_singletonMutex'); [void]$m.WaitOne(0); Wait-Process -Id ${process.pid}`;
  mutexHolder = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true, stdio: 'ignore' });
}

function releaseMultiInstanceMutex() {
  if (mutexHolder && mutexHolder.exitCode === null) mutexHolder.kill();
  mutexHolder = null;
}

// ---------- Installation / mise à jour de Roblox par BloxPlus ----------

function emitProgress(p) {
  send('roblox:progress', p);
  // Lancé sans fenêtre (clic sur le site) : on montre l'avancement si Roblox doit être installé.
  if ((p.phase === 'download' || p.phase === 'extract') && !mainWindow && !CAPTURE) showMainWindow(true);
}

let installing = null;
function installRoblox() {
  if (!installing) {
    installing = installer.ensure({
      extraRoots: versionRoots.filter((r) => r !== bloxplusVersions),
      onProgress: emitProgress,
      isRunning: async () => await robloxRunning(),
    }).then((r) => {
      if (store.data.roblox.latest !== r.version) { store.data.roblox.latest = r.version; store.save(); }
      return r;
    }).finally(() => { installing = null; });
  }
  return installing;
}

// Efface les versions de BloxPlus devenues inutiles (une mise à jour faite pendant une partie ne les a pas nettoyées).
async function cleanOldVersions() {
  try {
    const v = currentVersion();
    if (!v || !v.managedByBloxPlus || (await robloxRunning())) return;
    installer.cleanOld(bloxplusVersions, path.basename(v.dir));
  } catch { /* sans importance */ }
}

// BloxPlus doit rester le programme associé à roblox:// (le launcher officiel reprend l'association à ses mises à jour).
async function ensureProtocol() {
  if (CAPTURE || !store.data.protocolEnabled || !CAPS.protocol.ok) return;
  try { await robloxOs.registerProtocol(store); } catch { /* registre inaccessible */ }
}

// macOS, Linux : Roblox est lancé par son adaptateur (client officiel, Sober) ; rien n'est installé ni modifié.
async function launchElsewhere(uri) {
  need('launchRoblox');
  const r = await robloxOs.detectRoblox();
  if (!r.installed) throw new Error(PLATFORM.os === 'linux' ? "Sober (client Roblox non officiel) n'est pas installé." : "Roblox n'est pas installé : installez-le depuis roblox.com.");
  const target = uri ? history.parseLaunch(uri) : null;
  store.data.lastLaunch = target ? { ...target, at: Date.now() } : null;
  await robloxOs.launch(uri);
  return { ok: true, version: r.version, warnings: [], updated: false };
}

// Roblox réécrit ses réglages en se fermant : une limite choisie dans BloxPlus est remise avant chaque partie.
// En automatique, le choix fait dans le menu de Roblox est respecté.
function applyFpsLimit() {
  const limit = store.data.launch.fpsLimit;
  if (limit === 'auto' || !optimizer.FPS_LIMITS.includes(limit)) return;
  const cap = optimizer.fpsCap(limit);
  try { if (gamesettings.read()?.FramerateCap !== cap) gamesettings.write({ FramerateCap: cap }); } catch { /* fichier occupé */ }
}

async function launch(uri) {
  if (PLATFORM.os !== 'windows') return launchElsewhere(uri);
  const running = await robloxRunning();
  if (store.data.launch.multiInstance) ensureMultiInstanceMutex();
  else if (running && !uri) throw new Error('Roblox est déjà ouvert. Activez le multi-instance dans Paramètres pour ouvrir plusieurs fenêtres.');

  const warnings = [];
  let updated = false;
  try {
    updated = (await installRoblox()).updated;
  } catch (e) {
    if (!currentVersion()) throw new Error(`Roblox n'a pas pu être installé : ${e.message}`);
    warnings.push(`Mise à jour de Roblox impossible (${e.message}) : la version déjà installée est utilisée.`);
  }
  const v = currentVersion();
  if (!v) throw new Error('Roblox est introuvable.');
  prepareVersion(v, warnings);
  const target = uri ? history.parseLaunch(uri) : null;
  store.data.lastLaunch = target ? { ...target, at: Date.now() } : null; // pour marquer un serveur privé dans l'historique
  if (!running) applyFpsLimit();
  await robloxOs.launch(uri, v);
  ensureProtocol();

  if (store.data.launch.highPriority) {
    setTimeout(async () => {
      for (const pid of await pidsOf('RobloxPlayerBeta.exe')) {
        try { os.setPriority(pid, os.constants.priority.PRIORITY_HIGH); } catch { /* droits insuffisants */ }
      }
    }, 10000);
  }
  tracker.watchStart();
  return { ok: true, version: v.name, warnings, updated };
}

// ---------- Mode de jeu léger : passage de relais au gardien (CONTRACTS §2.3 bis) ----------

function gardienPath() {
  // Emballé : resources/gardien.exe (extraResources) ; en développement : native/gardien/ (npm run build:gardien).
  const candidates = [path.join(process.resourcesPath || '', 'gardien.exe'), path.join(__dirname, 'native', 'gardien', 'gardien.exe')];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// BloxPlus quitte entièrement ; le gardien (quelques Mo) le relance avec --after-play quand Roblox est fermé.
// Renvoie false si le gardien est introuvable : BloxPlus reste alors en mode complet.
function handOffToGardien() {
  const g = gardienPath();
  if (!g) return false;
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const args = ['--relaunch', exe];
  // electron.exe a besoin du dossier de l'application (hors version installée) ; --user-data-dir est transmis tel quel (essais).
  const extra = [...(app.isPackaged ? [] : [app.getAppPath()]), ...process.argv.filter((a) => a.startsWith('--user-data-dir='))];
  if (extra.length) args.push('--args', extra.map((a) => `"${a}"`).join(' '));
  if (store.data.launch.multiInstance) args.push('--multi');

  const previous = store.data.pendingSince;
  tracker.muted = true; // le temps de cette partie sera relu dans les logs
  store.data.pendingSince = Math.min(previous || Infinity, tracker.sessionStart);
  tracker.flush();
  const child = spawnDetached(g, args, { windowsHide: true });
  child.once('error', () => { // gardien impossible à lancer : on reste là
    tracker.muted = false;
    store.data.pendingSince = previous;
    enterPlayMode();
  });
  child.once('spawn', () => { releaseMultiInstanceMutex(); app.exit(0); });
  return true;
}

// Ajoute au temps de jeu les parties jouées pendant que BloxPlus était fermé, d'après l'horodatage des logs Roblox.
function reconstructSessions() {
  const since = store.data.pendingSince;
  if (!since) return;
  try {
    const sessions = logs.readSessions(logsDir, since - 60000).filter((s) => s.start >= since - 60000);
    const fresh = sessions.filter((s) => !store.data.countedLogs.includes(s.name));
    const r = logs.applySessions(store.data.playtime, sessions, store.data.countedLogs);
    store.data.countedLogs = r.counted;
    // Historique des serveurs : mêmes logs, une visite par segment (sans doublon avec le suivi en direct).
    for (const e of history.entriesFromSegments(fresh.flatMap((s) => s.segments), store.data.lastLaunch)) history.record(store.data.history, e);
    store.data.lastLaunch = null;
  } catch { /* logs illisibles : on abandonne ce relevé, sans bloquer le démarrage */ }
  store.data.pendingSince = null;
  store.save();
}

// Favoris de l'ancien format (liste d'universeId) → nouveau (§4.3). Les jeux inconnus de playtime sont retrouvés par l'API.
async function migrateFavorites() {
  const favs = store.data.favorites;
  if (history.normalizeFavorites(favs, store.data.playtime.byPlace)) store.save();
  const pending = favs.filter((f) => !f.placeId && f.universeId).map((f) => f.universeId).slice(0, 50);
  if (!pending.length || CAPTURE) return;
  try {
    const r = await api.request({ url: `https://games.roblox.com/v1/games?universeIds=${pending.join(',')}` });
    const placeByUniverse = Object.fromEntries((r.data || []).map((g) => [g.id, g.rootPlaceId]));
    if (history.fillPlaceIds(favs, placeByUniverse)) store.save();
  } catch { /* réessayé au prochain démarrage */ }
}

// Jeux récents dès le premier lancement (CONTRACTS §2.5) : complète lastPlayed / universeId d'après les anciens logs,
// sans toucher aux secondes (aucun temps inventé). Chaque log n'est lu qu'une fois tant qu'il ne change pas.
async function importOldGames() {
  try {
    const seen = store.data.logsImported;
    const { sessions, scanned } = await logs.readSessionsAsync(logsDir, { skip: (f) => seen[f.name] === f.mtime });
    const changed = logs.importHistory(store.data.playtime, sessions);
    store.data.logsImported = Object.fromEntries(scanned.map((f) => [f.name, f.mtime]));
    if (changed || sessions.length) store.save();
  } catch { /* logs illisibles : les jeux récents se rempliront en jouant */ }
}

// ---------- Infos sur le jeu en cours ----------

async function gameName(placeId, universeId) {
  try {
    const uid = universeId || (await api.request({ url: `https://apis.roblox.com/universes/v1/places/${placeId}/universe`, ttl: 3600e3 })).universeId;
    const g = await api.request({ url: `https://games.roblox.com/v1/games?universeIds=${uid}`, ttl: 600e3 });
    return { universeId: uid, name: g.data?.[0]?.name || null };
  } catch { return { universeId, name: null }; }
}

// Historique des serveurs (suivi en direct ; en mode léger c'est reconstructSessions qui s'en charge).
function recordVisit(cur, extra = {}) {
  const launch = store.data.lastLaunch;
  const fromLaunch = history.launchMatches(launch, cur.placeId, cur.joinedAt);
  if (fromLaunch && !extra.leftAt) store.data.lastLaunch = null; // ce lancement est servi
  history.record(store.data.history, {
    placeId: cur.placeId, universeId: cur.universeId, jobId: cur.jobId, joinedAt: cur.joinedAt,
    ...(extra.leftAt ? {} : { private: fromLaunch && !!launch.private }), ...extra,
  });
  store.save();
}

// Ferme la visite en cours (BloxPlus quitte pendant une partie suivie en direct).
function closeOpenVisit() {
  const cur = tracker.current;
  if (!cur?.joinedAt || !cur.ip) return;
  const now = Date.now();
  recordVisit(cur, { leftAt: now, seconds: (now - cur.joinedAt) / 1000 });
}

tracker.on('joined', async (cur) => {
  recordVisit(cur);
  const info = await gameName(cur.placeId, cur.universeId);
  if (info.universeId) history.record(store.data.history, { ...cur, universeId: info.universeId });
  const entry = store.data.playtime.byPlace[String(cur.placeId)];
  if (entry && info.name) { entry.name = info.name; entry.universeId = info.universeId; }
  if (tracker.current?.jobId === cur.jobId) tracker.current.name = info.name;

  if (store.data.notify.serverRegion && cur.ip) {
    try {
      const geo = await api.request({ url: `https://ipinfo.io/${encodeURIComponent(cur.ip)}/json`, ttl: 86400e3 }, { ipinfo: true });
      const region = [geo.city, geo.region, geo.country].filter(Boolean).join(', ');
      if (tracker.current?.jobId === cur.jobId) tracker.current.region = region;
      history.record(store.data.history, { ...cur, region });
      notify('Serveur rejoint', `${info.name || 'Jeu'} — serveur situé à ${region}`);
    } catch { /* service indisponible */ }
  }
  send('tracker:event', { type: 'joined', state: tracker.state() });
});
tracker.on('left', (cur) => {
  const now = Date.now();
  if (cur.ip) recordVisit(cur, { leftAt: now, seconds: (now - cur.joinedAt) / 1000 }); // sans adresse : connexion jamais établie
  send('tracker:event', { type: 'left', state: tracker.state() });
});
tracker.on('started', ({ initial } = {}) => {
  // Roblox tournait déjà à l'ouverture de BloxPlus : le joueur l'a ouvert exprès, on ne le cache pas.
  // Si une partie en mode léger est en cours, son temps sera relu dans les logs à la fin.
  if (initial && store.data.pendingSince) tracker.muted = true;
  if (!initial && !CAPTURE && store.data.launch.playMode !== 'complet' && handOffToGardien()) return;
  if (store.data.overlay.enabled) showOverlay();
  send('tracker:event', { type: 'started', state: tracker.state() });
  syncWatchers();
  if (!initial && !CAPTURE) enterPlayMode();
});
tracker.on('stopped', () => {
  if (store.data.pendingSince) { reconstructSessions(); tracker.muted = false; }
  hideOverlay();
  alertedAdmins.clear();
  syncWatchers();
  showMainWindow();
  send('tracker:event', { type: 'stopped', state: tracker.state() });
  ensureProtocol();
});

// ---------- Surveillance : amis en ligne & admins dans le serveur ----------

async function presenceOf(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await api.request({ url: 'https://presence.roblox.com/v1/presence/users', method: 'POST', body: { userIds: ids.slice(i, i + 50) } });
    out.push(...(r.userPresences || []));
  }
  return out;
}

let lastFriendState = null;
async function watchFriends() {
  const uid = store.data.profile.userId;
  if (!uid || !store.data.notify.friends) return;
  try {
    const fr = await api.request({ url: `https://friends.roblox.com/v1/users/${uid}/friends`, ttl: 300e3 });
    const ids = (fr.data || []).map((f) => f.id);
    if (!ids.length) return;
    const pres = await presenceOf(ids);
    const now = Date.now();
    const state = {};
    for (const p of pres) {
      state[p.userId] = p.userPresenceType;
      if (p.userPresenceType > 0) store.data.friendSeen[p.userId] = now;
    }
    store.save();
    if (lastFriendState && store.data.notify.friends) {
      const cameOnline = pres.filter((p) => p.userPresenceType > 0 && !(lastFriendState[p.userId] > 0));
      if (cameOnline.length) {
        const users = await api.request({ url: 'https://users.roblox.com/v1/users', method: 'POST', body: { userIds: cameOnline.map((p) => p.userId) }, ttl: 3600e3 });
        for (const u of users.data || []) {
          const p = cameOnline.find((x) => x.userId === u.id);
          notify(`${u.displayName} est en ligne`, p.userPresenceType === 2 ? `Joue à ${p.lastLocation || 'un jeu'}` : 'Sur Roblox');
        }
      }
    }
    lastFriendState = state;
  } catch { /* réseau */ }
}

// Les surveillances ne tournent que si une notification en dépend (légèreté).
let friendsTimer = null;
let adminsTimer = null;
function syncWatchers() {
  if (CAPTURE) return;
  const wantFriends = store.data.notify.friends && !!store.data.profile.userId;
  const wantAdmins = store.data.notify.adminInServer && (store.data.adminWatch.ids || []).length > 0 && tracker.running;
  if (wantFriends && !friendsTimer) {
    friendsTimer = setInterval(watchFriends, 90e3);
    setTimeout(watchFriends, 5000);
  } else if (!wantFriends && friendsTimer) {
    clearInterval(friendsTimer);
    friendsTimer = null;
    lastFriendState = null;
  }
  if (wantAdmins && !adminsTimer) adminsTimer = setInterval(watchAdmins, 60e3);
  else if (!wantAdmins && adminsTimer) { clearInterval(adminsTimer); adminsTimer = null; }
}

const alertedAdmins = new Set();
async function watchAdmins() {
  const cur = tracker.current;
  const ids = store.data.adminWatch.ids || [];
  if (!cur || !ids.length || !store.data.notify.adminInServer) return;
  try {
    const pres = await presenceOf(ids);
    const inServer = pres.filter((p) => p.gameId && p.gameId === cur.jobId);
    if (inServer.length) {
      const users = await api.request({ url: 'https://users.roblox.com/v1/users', method: 'POST', body: { userIds: inServer.map((p) => p.userId) }, ttl: 3600e3 });
      for (const u of users.data || []) {
        const key = `${cur.jobId}:${u.id}`;
        if (alertedAdmins.has(key)) continue;
        alertedAdmins.add(key);
        notify('Admin dans ton serveur !', `${u.displayName} (@${u.name}) est sur le même serveur que toi.`);
      }
      send('tracker:event', { type: 'admins', admins: inServer.map((p) => p.userId) });
    }
  } catch { /* réseau */ }
}

function notify(title, body) {
  if (CAPTURE || !Notification.isSupported()) return;
  new Notification({ title, body, silent: false }).show();
}

// ---------- Overlay du temps de jeu ----------

function showOverlay() {
  if (overlayWindow) return;
  const { workArea } = screen.getPrimaryDisplay();
  overlayWindow = new BrowserWindow({
    width: 250, height: 70, x: workArea.x + workArea.width - 270, y: workArea.y + 20,
    frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: false,
    alwaysOnTop: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setIgnoreMouseEvents(true);
  overlayWindow.loadFile(path.join(__dirname, '..', 'overlay', 'overlay.html'));
  overlayWindow.once('ready-to-show', () => overlayWindow?.showInactive());
  overlayWindow.on('closed', () => { overlayWindow = null; });
  overlayTimer = setInterval(() => {
    overlayWindow?.webContents.send('overlay:update', { ...tracker.state(), today: store.data.playtime.byDay[logs.localDay()] || 0 });
  }, 1000);
}

function hideOverlay() {
  clearInterval(overlayTimer);
  overlayTimer = null;
  overlayWindow?.close();
  overlayWindow = null;
}

// ---------- Mise à jour de BloxPlus (CONTRACTS §4.1) ----------

const updateDir = path.join(userData, 'update');
// Version portable (PORTABLE_EXECUTABLE_DIR, electron-builder) ou OS sans installateur automatique : lien seulement.
const isPortable = () => !!process.env.PORTABLE_EXECUTABLE_DIR || !CAPS.autoUpdate.ok;
let updateInfo = null; // dernier résultat de updater.check (avec l'asset à télécharger)
let updateCheckedAt = 0;
let updateReady = null; // { file, asset } : installateur téléchargé et vérifié, gardé avec l'asset qui le décrit
let updateChecking = null;
let updateDownload = null; // verrou : un seul téléchargement à la fois
let updateInstalling = null; // verrou : une seule installation (gardé si l'installateur est parti : BloxPlus quitte)

function updateSummary() {
  const i = updateInfo || { current: app.getVersion(), latest: app.getVersion(), available: false, notes: '', url: '' };
  return { current: i.current, latest: i.latest, available: i.available, notes: i.notes, portable: isPortable(), url: i.url, ready: !!updateReady };
}

// Vérification partagée ; un résultat de moins d'une minute est réutilisé (la page peut la demander à chaque ouverture).
function checkUpdate() {
  if (updateInfo && Date.now() - updateCheckedAt < 60e3) return Promise.resolve(updateSummary());
  if (!updateChecking) {
    updateChecking = updater.check({ current: app.getVersion(), beta: !!store.data.update.beta }).then((info) => {
      if (!info.available || updateInfo?.latest !== info.latest) updateReady = null; // la version visée a changé
      updateInfo = info;
      updateCheckedAt = store.data.update.lastCheck = Date.now();
      store.save();
      // Rien à installer : les anciens installateurs et .partial ne servent plus.
      if (!info.available && !updateDownload && !updateInstalling) updater.cleanup(updateDir, null);
      return updateSummary();
    }, (e) => { throw new Error(updater.friendly(e)); }).finally(() => { updateChecking = null; });
  }
  return updateChecking;
}

// Télécharge l'installateur de la version visée → { file, asset }. Un échec ne laisse pas de .partial (updater.download).
function downloadUpdate() {
  if (!updateDownload) {
    const target = updateInfo;
    const asset = target?.asset;
    updateDownload = updater.download(asset, updateDir, { onProgress: (p) => send('update:progress', { phase: 'download', ...p }) })
      .then((file) => {
        const ready = { file, asset };
        if (updateInfo === target) { // sinon une vérification a changé la version visée pendant le téléchargement
          updateReady = ready;
          updater.cleanup(updateDir, path.basename(file));
        }
        send('update:progress', { phase: 'ready', done: asset.size, total: asset.size });
        return ready;
      }, (e) => {
        const message = updater.friendly(e);
        send('update:progress', { phase: 'error', done: 0, total: 0, message });
        throw new Error(message);
      }).finally(() => { updateDownload = null; });
  }
  return updateDownload;
}

// Installe la mise à jour puis quitte. Portable : seulement le lien de la release. Un second appel reçoit la même promesse.
function installUpdate() {
  if (!updateInstalling) {
    updateInstalling = runInstall().then((r) => {
      if (!r.started) updateInstalling = null;
      return r;
    }, (e) => { updateInstalling = null; throw e; });
  }
  return updateInstalling;
}

async function runInstall() {
  if (!updateInfo?.available) await checkUpdate();
  if (!updateInfo?.available) throw new Error('Aucune mise à jour disponible.');
  if (isPortable()) { openExternal(updateInfo.url); return { started: false, url: updateInfo.url }; }
  if (!app.isPackaged) throw new Error("La mise à jour automatique n'est pas disponible en développement.");
  const playing = () => { if (tracker.running) throw new Error('Fermez Roblox avant de mettre à jour BloxPlus.'); };
  playing();
  const ready = updateReady || await downloadUpdate();
  playing(); // Roblox a pu être lancé pendant le téléchargement
  if (ready !== updateReady) throw new Error('La version disponible a changé pendant le téléchargement : relancez la mise à jour.');
  try {
    await updater.launchInstaller(ready.file, ready.asset); // revérifie la taille et le sha256 juste avant
  } catch (e) {
    updateReady = null; // fichier douteux : il sera retéléchargé
    const message = updater.friendly(e);
    send('update:progress', { phase: 'error', done: 0, total: 0, message });
    throw new Error(message);
  }
  tracker.flush();
  releaseMultiInstanceMutex();
  setTimeout(() => app.exit(0), 300); // laisse partir la réponse à la page ; l'installateur attend la fin de BloxPlus
  return { started: true };
}

// Au démarrage (au plus une fois par 6 h, si `update.auto`) : vérifie, puis télécharge en arrière-plan (jamais en jeu).
function scheduleUpdateCheck() {
  const u = store.data.update;
  if (CAPTURE || !u.auto || Date.now() - u.lastCheck < updater.CHECK_EVERY_MS) return;
  setTimeout(async () => {
    try {
      const s = await checkUpdate(); // sans mise à jour, checkUpdate vide le dossier
      if (s.available && !s.portable && app.isPackaged && !tracker.running && !updateInstalling) await downloadUpdate();
    } catch { /* silencieux : la vérification se refait dans Paramètres */ }
  }, 15e3);
}

// ---------- Fenêtre ----------

function send(channel, payload) {
  mainWindow?.webContents.send(channel, payload);
}

// Pendant le jeu : fenêtre détruite (processus de rendu libéré), seule l'icône de notification reste.
function enterPlayMode() {
  playHidden = true;
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip('BloxPlus — en jeu');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Ouvrir BloxPlus', click: () => showMainWindow(true) },
      { label: 'Quitter', click: () => { playHidden = false; app.quit(); } },
    ]));
    tray.on('click', () => showMainWindow(true));
  }
  if (mainWindow) mainWindow.destroy();
}

// Affiche BloxPlus au premier plan (recrée la fenêtre si elle a été détruite). Appelé quand Roblox se ferme.
function showMainWindow(force = false) {
  if (!force && !playHidden && !mainWindow) return;
  playHidden = false;
  if (tray) { tray.destroy(); tray = null; }
  if (!mainWindow) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  bringToFront(mainWindow);
}

function bringToFront(win) {
  win.show();
  win.setAlwaysOnTop(true);
  win.moveTop();
  win.focus();
  win.setAlwaysOnTop(false);
}

// Fond de la fenêtre avant le chargement de la page : celui du thème (styles.css), après nativeTheme.themeSource.
const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#090b11' : '#f4f5f9');

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 800, minWidth: 800, minHeight: 560, // CONTRACTS §5.4
    frame: false, backgroundColor: windowBackground(), show: false,
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => { if (!CAPTURE) bringToFront(mainWindow); });
  mainWindow.on('maximize', () => send('win:state', { maximized: true }));
  mainWindow.on('unmaximize', () => send('win:state', { maximized: false }));
  mainWindow.on('closed', () => { mainWindow = null; if (!playHidden) hideOverlay(); });
  if (CAPTURE) mainWindow.webContents.once('did-finish-load', runCapture);
}

// Mode capture : enregistre une image de chaque onglet (utilisé pour la doc et les tests).
async function runCapture() {
  const out = process.env.CAPTURE_DIR || path.join(ROOT, 'captures');
  fs.mkdirSync(out, { recursive: true });
  const tabs = ['home', 'games', 'friends', 'admins', 'optimize', 'shaders', 'settings'];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(2500);
  for (const tab of tabs) {
    await mainWindow.webContents.executeJavaScript(`App.go('${tab}')`);
    await wait(tab === 'admins' || tab === 'games' || tab === 'optimize' ? 7000 : 3000);
    const img = await mainWindow.webContents.capturePage();
    fs.writeFileSync(path.join(out, `${tab}.png`), img.toPNG());
  }
  await mainWindow.webContents.executeJavaScript("App.go('games'); Views.games.openGame(994732206)");
  await wait(7000);
  fs.writeFileSync(path.join(out, 'game-details.png'), (await mainWindow.webContents.capturePage()).toPNG());
  const errors = await mainWindow.webContents.executeJavaScript('window.__errors || []');
  fs.writeFileSync(path.join(out, 'errors.json'), JSON.stringify(errors, null, 2));
  app.exit(0);
}

// Liens ouverts dans le navigateur : https vers Roblox, GitHub, Discord seulement (CONTRACTS §5.0).
const EXTERNAL_HOSTS = [/^(www\.)?roblox\.com$/, /^github\.com$/, /^(www\.)?discord\.(com|gg)$/, /^play\.google\.com$/]; // Google Play : ChromeOS
function openExternal(url) {
  let u;
  try { u = new URL(String(url)); } catch { return; }
  if (u.protocol === 'https:' && !u.username && !u.password && !u.port && EXTERNAL_HOSTS.some((re) => re.test(u.hostname))) shell.openExternal(u.href);
}

// ---------- Garde des fenêtres (CONTRACTS §5.0) ----------
// Seules les deux pages de l'application (fenêtre principale et overlay) parlent au processus principal ; aucune
// navigation hors de ces pages, aucune nouvelle fenêtre, aucun <webview>.
// Comparaison par chemin de fichier normalisé (et non par texte d'URL) : encodage des accents, casse du lecteur sous
// Windows, app.asar de la version empaquetée (revue 3.0, point 5).
const samePath = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const PAGE_FILES = [path.join(__dirname, '..', 'renderer', 'index.html'), path.join(__dirname, '..', 'overlay', 'overlay.html')].map(samePath);
function isAppPage(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'file:' || u.host) return false; // file://serveur/partage : jamais
    return PAGE_FILES.includes(samePath(fileURLToPath(u)));
  } catch { return false; }
}

function trustedSender(e) {
  const frame = e.senderFrame;
  if (!frame || frame.parent || !isAppPage(frame.url)) return false;
  return [mainWindow, overlayWindow].some((w) => w && !w.isDestroyed() && w.webContents === e.sender);
}

app.on('web-contents-created', (_e, wc) => {
  const guard = (ev, url) => { if (!isAppPage(url)) ev.preventDefault(); };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
  wc.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
});

// ---------- IPC ----------

function currentVersion() {
  return findPlayerVersionDir(store.data.roblox.latest);
}

const handlers = {
  'app:info': () => {
    const v = currentVersion();
    return { version: app.getVersion(), roblox: v ? { dir: v.dir, name: v.name, managedByBloxPlus: v.managedByBloxPlus } : null, userData, modsDir };
  },
  // → { info, capabilities, roblox, versions } (CONTRACTS §5.1)
  'system:info': async () => ({
    info: PLATFORM,
    capabilities: CAPS,
    roblox: await robloxOs.detectRoblox(store.data.roblox.latest),
    versions: { app: app.getVersion(), electron: process.versions.electron, node: process.versions.node },
  }),
  'update:check': () => checkUpdate(),
  'update:install': () => installUpdate(),
  'win:minimize': () => mainWindow.minimize(),
  'win:maximize': () => (mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()),
  'win:close': () => mainWindow.close(),
  'shell:open': (url) => openExternal(url),
  // Dossiers seulement, et seulement dans userData, le dossier des mods ou la version de Roblox (CONTRACTS §5.0).
  'shell:openPath': (p) => {
    if (typeof p !== 'string' || !p) throw new Error('Dossier non autorisé.');
    const target = path.resolve(p);
    const inside = (dir) => {
      const r = path.relative(path.resolve(dir), target);
      return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
    };
    if (![userData, modsDir, currentVersion()?.dir].filter(Boolean).some(inside)) throw new Error('Dossier non autorisé.');
    let st;
    try { st = fs.statSync(target); } catch { throw new Error('Dossier introuvable.'); }
    if (!st.isDirectory()) throw new Error('Seuls les dossiers peuvent être ouverts.');
    return shell.openPath(target);
  },

  'store:get': () => store.data,
  'store:set': (key, value) => {
    value = settings.validate(key, value); // liste complète des clés modifiables (CONTRACTS §5.0)
    store.set(key, value);
    if (key.startsWith('launch.multiInstance') && !value) releaseMultiInstanceMutex();
    if (key === 'overlay.enabled') (value && tracker.running ? showOverlay() : hideOverlay());
    if (/^(notify|adminWatch|profile)/.test(key)) syncWatchers();
    if (key === 'appearance.theme') {
      nativeTheme.themeSource = value;
      mainWindow?.setBackgroundColor(windowBackground());
    }
    return store.data;
  },
  'api:request': (opts) => api.request(opts), // API Roblox seulement : ipinfo.io n'est jamais ouvert à la page (D19)

  'roblox:launch': (uri) => {
    if (uri != null && !/^roblox(-player)?:/i.test(uri)) throw new Error('Lien de lancement invalide');
    return launch(uri);
  },
  'roblox:install': async () => {
    need('installRoblox');
    const r = await installRoblox();
    return { version: r.version, updated: r.updated };
  },
  'roblox:state': () => tracker.state(),

  // Historique des serveurs et favoris (CONTRACTS §4.3).
  'history:list': (opts) => history.list(store.data.history, store.data.playtime.byPlace, opts || {}),
  'history:clear': () => {
    const cleared = store.data.history.length;
    store.data.history = [];
    store.save();
    return { cleared };
  },
  'favorites:list': () => history.listFavorites(store.data.favorites),
  'favorites:toggle': (placeId) => {
    const id = history.checkPlaceId(placeId);
    const { on, entry } = history.toggleFavorite(store.data.favorites, id, store.data.playtime.byPlace[String(id)]?.universeId);
    store.save();
    if (on && !entry.universeId) { // universeId retrouvé en arrière-plan : la page n'attend pas
      gameName(id).then((info) => { if (info.universeId) { entry.universeId = info.universeId; store.save(); } });
    }
    return on;
  },

  'fflags:get': () => ({ flags: store.data.fflags, allowlist: fflags.ALLOWLIST, presetFlags: fflags.PRESET_FLAGS }),
  'fflags:set': (flags) => {
    need('fastFlags');
    flags = fflags.validate(flags);
    store.set('fflags', flags);
    const v = currentVersion();
    if (v) fflags.writeToVersion(v.dir, flags);
    return { ok: true, written: !!v };
  },

  'optimizer:detect': async () => {
    const hw = await optimizer.detectHardware();
    store.set('hardware', hw);
    return hw;
  },
  'optimizer:presets': () => optimizer.PRESETS,
  'optimizer:gameSettings': () => gamesettings.read(),
  'optimizer:apply': async (id) => {
    if (typeof id !== 'string' || !Object.hasOwn(optimizer.PRESETS, id)) throw new Error('Niveau inconnu');
    need('fastFlags'); // FastFlags + réglages graphiques de Roblox sous Windows
    const preset = optimizer.PRESETS[id];
    const flags = { ...store.data.fflags };
    for (const k of optimizer.PRESET_KEYS) delete flags[k];
    Object.assign(flags, preset.flags);
    store.data.fflags = flags;
    store.data.preset = id;
    store.save();
    const v = currentVersion();
    if (v) fflags.writeToVersion(v.dir, flags);
    const running = await robloxRunning();
    let settingsWritten = false;
    if (!running) {
      settingsWritten = gamesettings.write({ ...preset.settings, FramerateCap: optimizer.fpsCap(store.data.launch.fpsLimit, id, store.data.hardware) });
    }
    return { ok: true, settingsWritten, running };
  },
  // → { ok, written, running } : si Roblox est ouvert, la limite sera écrite au prochain lancement par BloxPlus.
  'optimizer:setFpsLimit': async (limit) => {
    if (!optimizer.FPS_LIMITS.includes(limit)) throw new Error("Limite d'images/s inconnue.");
    need('fastFlags');
    store.set('launch.fpsLimit', limit);
    const running = await robloxRunning();
    const cap = optimizer.fpsCap(limit, store.data.preset, store.data.hardware);
    return { ok: true, running, written: running ? false : gamesettings.write({ FramerateCap: cap }) };
  },
  'optimizer:tweaks': async () => {
    const v = currentVersion();
    return v ? optimizer.windowsTweakState(v.exe) : { gpu: false, fso: false };
  },
  'optimizer:setTweak': async (name, on) => {
    if (!['gpu', 'fso'].includes(name) || typeof on !== 'boolean') throw new Error('Réglage Windows inconnu.');
    const v = currentVersion();
    if (!v) throw new Error('Roblox introuvable');
    if (name === 'gpu') await optimizer.setHighPerformanceGpu(v.exe, on);
    if (name === 'fso') await optimizer.setFullscreenOptimizationsDisabled(v.exe, on);
    return optimizer.windowsTweakState(v.exe);
  },
  'optimizer:clean': () => optimizer.cleanCache(),

  'mods:list': () => mods.ensureModsDir(modsDir),
  'mods:open': () => { mods.ensureModsDir(modsDir); return shell.openPath(modsDir); },
  'mods:restore': () => {
    const v = currentVersion();
    return v ? mods.restore(v.dir) : 0;
  },

  'shaders:status': () => shaders.status(reshadeStore, store.data.shaders),
  'shaders:presets': () => shaders.listPresets(presetsDir),
  // → { result: 'applied' | 'pending' | 'downloading' | 'error', running, message? } (CONTRACTS §2.4)
  'shaders:set': async (cfg = {}) => {
    need('shaders');
    const next = { ...store.data.shaders };
    if (typeof cfg.enabled === 'boolean') next.enabled = cfg.enabled;
    if (cfg.preset !== undefined) {
      if (!shaders.listPresets(presetsDir).some((p) => p.id === cfg.preset)) return { result: 'error', running: false, message: 'Style de shaders inconnu.' };
      next.preset = cfg.preset;
    }
    store.set('shaders', next);
    const running = await robloxRunning();
    if (next.enabled && !shaders.status(reshadeStore, next).installed) {
      installShaders().then(() => applyShadersIfIdle()).catch(() => { /* l'erreur est déjà signalée par shaders:progress */ });
      return { result: 'downloading', running };
    }
    const v = currentVersion();
    if (!v || running) return { result: 'pending', running };
    try {
      shaders.apply(v.dir, reshadeStore, presetsDir, next);
      return { result: 'applied', running };
    } catch (e) {
      return { result: 'error', running, message: e.message };
    }
  },

  'protocol:get': () => protocol.isRegistered(),
  'protocol:set': async (on) => {
    need('protocol');
    if (typeof on !== 'boolean') throw new Error('Valeur refusée pour le protocole.');
    if (on) await protocol.register(store);
    else await protocol.unregister(store, currentVersion()?.exe);
    store.set('protocolEnabled', on);
    return protocol.isRegistered();
  },

  'playtime:get': () => ({ ...store.data.playtime, level: levelFromXp(store.data.playtime.xp) }),
};

for (const [channel, fn] of Object.entries(handlers)) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!trustedSender(e)) throw new Error('Appel refusé : la demande ne vient pas de BloxPlus.');
    return fn(...args);
  });
}

// ---------- Démarrage ----------

async function handleUri(uri) {
  try {
    await launch(uri);
  } catch (e) {
    notify('BloxPlus', e.message);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const uri = protocol.extractUri(argv);
    if (uri) return handleUri(uri);
    showMainWindow(true);
  });

  app.whenReady().then(async () => {
    nativeTheme.themeSource = ['system', 'dark', 'light'].includes(store.data.appearance.theme) ? store.data.appearance.theme : 'system';
    app.setAppUserModelId('com.bibouze.bloxplus');
    // Premier lancement : on reprend les FastFlags déjà présents dans Roblox pour ne rien perdre.
    if (!store.data.fflagsImported) {
      const v = currentVersion();
      if (v) store.data.fflags = { ...fflags.readFromVersion(v.dir), ...store.data.fflags };
      store.data.fflagsImported = true;
      store.save();
    }
    mods.ensureModsDir(modsDir);
    // Style de shaders inconnu dans un ancien config.json (revue 3.0) : retour au style par défaut.
    try {
      if (!shaders.listPresets(presetsDir).some((p) => p.id === store.data.shaders.preset)) store.set('shaders.preset', DEFAULTS.shaders.preset);
    } catch { /* dossier des styles illisible : apply refuse déjà tout style inconnu */ }
    migrateFavorites(); // sans attendre : la liste est déjà au bon format, seuls les placeId manquants arrivent après
    // minimizeOnLaunch (v1) → hideDuringPlay (1.1) → playMode (1.5) : on reprend le choix de l'utilisateur.
    const launchCfg = store.data.launch;
    if ('minimizeOnLaunch' in launchCfg) {
      launchCfg.hideDuringPlay = launchCfg.minimizeOnLaunch;
      delete launchCfg.minimizeOnLaunch;
    }
    if ('hideDuringPlay' in launchCfg) {
      launchCfg.playMode = launchCfg.hideDuringPlay === false ? 'complet' : 'leger';
      delete launchCfg.hideDuringPlay;
      store.save();
    }

    // Retour d'une partie jouée en mode léger (--after-play) ou reprise après un arrêt brutal : on relit les logs.
    if (store.data.pendingSince && !(await robloxRunning())) reconstructSessions();

    if (!CAPTURE) tracker.start();
    const uri = protocol.extractUri(process.argv);
    if (uri && !CAPTURE) {
      // Lancé depuis le site : pas de fenêtre, seulement l'icône ; elle apparaît à la fin de la partie
      // (ou tout de suite si Roblox ne démarre pas).
      enterPlayMode();
      await handleUri(uri);
      importOldGames();
      setTimeout(() => { if (playHidden && !tracker.running) showMainWindow(true); }, 120e3);
    } else {
      if (uri) await handleUri(uri);
      if (!CAPTURE) await importOldGames(); // avant la fenêtre : l'Accueil trouve déjà les jeux récents
      if (!mainWindow) createWindow(); // la mise à jour de Roblox a pu l'ouvrir déjà
      if (uri) mainWindow.once('ready-to-show', () => mainWindow.minimize());
    }

    await ensureProtocol();
    syncWatchers();
    cleanOldVersions();
    if (!uri) scheduleUpdateCheck();
  });

  app.on('before-quit', () => {
    closeOpenVisit();
    tracker.stop();
    releaseMultiInstanceMutex();
  });

  app.on('window-all-closed', () => {
    if (playHidden) return; // en jeu : seule l'icône de notification reste
    tracker.stop();
    releaseMultiInstanceMutex();
    app.quit();
  });
}
