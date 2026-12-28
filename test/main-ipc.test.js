// Cœur 3.0, défauts 2 et 3 (revue du 2026-11-14) : le vrai src/main/main.js est chargé avec un faux Electron, et ses
// canaux IPC sont appelés comme le ferait la page. Aucune fenêtre, aucun programme lancé, aucun registre, aucun réseau.
const test = require('node:test');
const assert = require('node:assert');
const childProcess = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const SRC = path.join(__dirname, '..', 'src');
const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-ipc-'));

// Avant le chargement de main.js : dossiers de Roblox vides, et clé de registre d'essai (deuxième sécurité).
for (const k of ['LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)']) process.env[k] = racine;
process.env.BLOXPLUS_REG_BASE = 'HKCU\\Software\\BloxPlusTest';

const programmes = []; // programmes que BloxPlus aurait lancés (reg.exe, tasklist.exe…)
childProcess.execFile = (file, args, _opts, cb) => { programmes.push([file, ...args]); cb(new Error('essai'), '', ''); };
childProcess.spawn = (file, args) => { programmes.push([file, ...args]); throw new Error('spawn interdit pendant les essais'); };
const adresses = []; // adresses que BloxPlus aurait appelées
globalThis.fetch = async (url) => { adresses.push(String(url)); return { ok: true, status: 200, json: async () => ({ city: 'Paris' }) }; };

const canaux = {};
const app = Object.assign(new EventEmitter(), {
  isPackaged: false,
  getPath: () => racine,
  getAppPath: () => path.join(SRC, '..'),
  getVersion: () => '0.0.0',
  requestSingleInstanceLock: () => true,
  whenReady: () => new Promise(() => {}), // le démarrage réel n'a jamais lieu
  quit: () => {},
  exit: () => {},
});
class BrowserWindow extends EventEmitter {
  constructor() {
    super();
    this.webContents = Object.assign(new EventEmitter(), { send: () => {} });
    BrowserWindow.derniere = this;
  }
  loadFile() {}
  isDestroyed() { return false; }
}
const electron = { app, BrowserWindow, ipcMain: { handle: (canal, fn) => { canaux[canal] = fn; } }, nativeTheme: { shouldUseDarkColors: true } };
const chargement = Module._load;
Module._load = function charger(demande, ...reste) { return demande === 'electron' ? electron : chargement.call(this, demande, ...reste); };
require('../src/main/main');

app.emit('second-instance', {}, []); // crée la fenêtre principale par le vrai chemin du code
const PAGE = pathToFileURL(path.join(SRC, 'renderer', 'index.html')).href;
const appel = (frame = {}) => ({ sender: BrowserWindow.derniere.webContents, senderFrame: { parent: null, url: PAGE, ...frame } });
const page = async (canal, ...args) => canaux[canal](appel(), ...args);
const windows = { skip: process.platform !== 'win32' && 'canaux propres à Windows' };

test('protocol:set : tout ce qui n\'est pas un booléen est refusé, sans toucher au registre', windows, async () => {
  const avant = programmes.length;
  for (const v of ['false', 'true', 1, 0, null, undefined, {}, []]) {
    await assert.rejects(page('protocol:set', v), /Valeur refusée pour le protocole/, JSON.stringify(v));
  }
  assert.strictEqual(programmes.length, avant);
  // Contre-épreuve : un vrai booléen passe et appelle bien reg.exe (ici remplacé), sur la clé d'essai.
  await page('protocol:set', true);
  const ajouts = programmes.slice(avant).filter((p) => p[0] === 'reg.exe' && p[1] === 'add');
  assert.ok(ajouts.length > 0);
  assert.ok(ajouts.every((p) => p[2].startsWith('HKCU\\Software\\BloxPlusTest\\')));
});

test('optimizer:setTweak : nom inconnu ou valeur non booléenne refusés, sans toucher au registre', windows, async () => {
  const avant = programmes.length;
  for (const [nom, v] of [['gpu', 'false'], ['fso', 1], ['gpu', undefined], ['autre', true], ['__proto__', true], [['gpu'], true]]) {
    await assert.rejects(page('optimizer:setTweak', nom, v), /Réglage Windows inconnu/, `${nom} ${v}`);
  }
  assert.strictEqual(programmes.length, avant);
});

test('optimizer:setFpsLimit : « sans limite » écrit dans les réglages de Roblox, gardé par les niveaux, valeurs inconnues refusées', windows, async () => {
  const { globalSettingsFile } = require('../src/main/lib/paths');
  assert.ok(globalSettingsFile.startsWith(racine)); // jamais les vrais réglages
  fs.mkdirSync(path.dirname(globalSettingsFile), { recursive: true });
  fs.writeFileSync(globalSettingsFile, '<Properties>\n<int name="FramerateCap">240</int>\n<bool name="Fullscreen">true</bool>\n</Properties>');
  const cap = () => /name="FramerateCap">(\d+)</.exec(fs.readFileSync(globalSettingsFile, 'utf8'))[1];
  for (const v of [9999, '240', null, undefined, -1, {}, '__proto__']) await assert.rejects(page('optimizer:setFpsLimit', v), /images\/s inconnue/, String(v));
  assert.strictEqual(cap(), '240');
  assert.deepStrictEqual(await page('optimizer:setFpsLimit', 'none'), { ok: true, running: false, written: true });
  assert.strictEqual(cap(), '9999');
  await page('optimizer:apply', 'ultra');
  assert.strictEqual(cap(), '9999');
  await page('optimizer:setFpsLimit', 'auto');
  assert.strictEqual(cap(), '60'); // ultra, écran inconnu
  assert.match(fs.readFileSync(globalSettingsFile, 'utf8'), /Fullscreen">true/);
});

test('api:request : la page ne peut pas appeler ipinfo.io, même en ajoutant l\'option interne', async () => {
  const url = 'https://ipinfo.io/1.1.1.1/json';
  await assert.rejects(page('api:request', { url }), /Hôte non autorisé : ipinfo\.io/);
  await assert.rejects(page('api:request', { url, ipinfo: true, internal: { ipinfo: true } }, { ipinfo: true }), /Hôte non autorisé/);
  assert.deepStrictEqual(adresses, []);
  // Contre-épreuves : l'appel interne reste possible (région du serveur), puis la page ne peut pas lire sa copie en cache.
  const api = require('../src/main/lib/api');
  assert.deepStrictEqual(await api.request({ url, ttl: 60000 }, { ipinfo: true }), { city: 'Paris' });
  await assert.rejects(page('api:request', { url, ttl: 60000 }), /Hôte non autorisé/);
  await page('api:request', { url: 'https://users.roblox.com/v1/users/1' });
  assert.deepStrictEqual(adresses, [url, 'https://users.roblox.com/v1/users/1']);
});

test('appelant : seule la page de BloxPlus est écoutée', () => {
  const refus = /la demande ne vient pas de BloxPlus/;
  const ailleurs = pathToFileURL(path.join(racine, 'index.html')).href;
  for (const frame of [{ parent: {} }, { url: 'https://www.roblox.com/' }, { url: ailleurs }, { url: 'file://serveur/index.html' }, { url: '' }]) {
    assert.throws(() => canaux['store:get'](appel(frame)), refus, frame.url);
  }
  assert.throws(() => canaux['store:get']({ ...appel(), sender: {} }), refus);
  assert.throws(() => canaux['store:get']({ ...appel(), senderFrame: null }), refus);
  assert.ok(canaux['store:get'](appel({ url: `${PAGE}#accueil` })).launch);
});
