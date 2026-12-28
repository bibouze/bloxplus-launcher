// Cœur 3.0 (sécurité, CONTRACTS §5.0) : cas signalés par l'[INFO] de Cœur du 2026-11-14.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const settings = require('../src/main/lib/settings');
const { JsonStore } = require('../src/main/lib/store');
const fflags = require('../src/main/lib/fflags');
const shaders = require('../src/main/lib/shaders');
const installer = require('../src/main/lib/installer');
const updater = require('../src/main/lib/updater');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bp-secu-'));

// Pollue Object.prototype le temps de `fn`, puis nettoie quoi qu'il arrive.
async function avecPollution(props, fn) {
  for (const [k, v] of Object.entries(props)) Object.defineProperty(Object.prototype, k, { value: v, configurable: true, writable: true });
  try { return await fn(); } finally { for (const k of Object.keys(props)) delete Object.prototype[k]; }
}

test('settings.validate : clés hors liste (shaders.preset, favorites, fflags…) refusées', () => {
  for (const k of ['shaders.preset', 'favorites', 'fflags', 'history', 'playtime.totalSeconds']) {
    assert.throws(() => settings.validate(k, 'x'), /Clé non modifiable/, k);
  }
  assert.throws(() => settings.validate('language', 'de'), /^Error: Langue non prise en charge\.$/);
  assert.deepStrictEqual(Object.keys(settings.validate('profile', { userId: 1, username: 'a', displayName: 'b', z: 1 })).sort(), ['displayName', 'userId', 'username']);
});

test('store.set : a.__proto__.x, launch.constructor.prototype.x, a..b refusés ; fichier "__proto__" sans effet', () => {
  const f = path.join(tmp(), 'config.json');
  fs.writeFileSync(f, '{"__proto__":{"x":1},"a":{"__proto__":{"x":2}}}');
  const s = new JsonStore(f, { a: {}, launch: {} });
  for (const k of ['a.__proto__.x', 'launch.constructor.prototype.x', 'a..b', '.a', 'a.']) assert.throws(() => s.set(k, 1), /Clé non modifiable/, k);
  assert.strictEqual(({}).x, undefined);
  assert.strictEqual(s.data.a.x, undefined);
});

test('own : Object.prototype.allowLocalHttp ne permet pas le HTTP local (installer.getText)', async () => {
  await avecPollution({ allowLocalHttp: true }, async () => {
    await assert.rejects(installer.getText('http://127.0.0.1:9/x', {}), /Hôte non autorisé/);
    await assert.rejects(installer.getText('http://127.0.0.1:9/x'), /Hôte non autorisé/);
  });
});

test('own : Object.prototype.apiUrl est ignoré par updater.check (aucune requête vers lui)', async () => {
  // Aucun hôte permis : l'erreur doit nommer api.github.com (adresse par défaut), pas l'adresse polluée.
  await avecPollution({ apiUrl: 'http://127.0.0.1:9/evil' }, async () => {
    await assert.rejects(updater.check({ current: '1.0.0', net: { hosts: [] } }), /Hôte non autorisé : api\.github\.com/);
  });
});

test('fflags.validate : refuse les listes invalides, accepte bool/nombre/chaîne/null', () => {
  for (const bad of [null, 'x', 1, [], [{ FFlagA: true }]]) assert.throws(() => fflags.validate(bad), /invalide/);
  const trop = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`FFlagX${i}`, true]));
  assert.throws(() => fflags.validate(trop), /Trop de FastFlags/);
  for (const k of ['__proto__', 'constructor', 'FlagX', 'FFlag', 'XFFlagA', 'FFlagA-b', 'FFlagA b']) {
    assert.throws(() => fflags.validate(JSON.parse(`{${JSON.stringify(k)}:true}`)), /Nom de FastFlag invalide/, k);
  }
  for (const v of [{}, [], NaN, Infinity, 'x'.repeat(1001)]) assert.throws(() => fflags.validate({ FIntA: v }), /Valeur invalide/);
  const ok = { FFlagA: true, DFIntB: 3, SFStringC: 'x'.repeat(1000), FLogD: null, DFFlagE: false, FIntF: -1.5 };
  assert.deepStrictEqual(fflags.validate(ok), ok);
  assert.strictEqual(({}).polluted, undefined);
});

test('shaders.apply : preset inconnu ou « ../x » → aucun .ini écrit, PresetPath intact', () => {
  const racine = tmp();
  const versionDir = path.join(racine, 'version');
  const presetsDir = path.join(racine, 'presets');
  fs.mkdirSync(versionDir);
  fs.mkdirSync(presetsDir);
  // ReShade déjà en place et conforme à une empreinte d'essai (sinon apply s'arrête avant le style : shaders.test.js).
  const pin = { version: '1.0.0', dllSha256: crypto.createHash('sha256').update('faux').digest('hex') };
  fs.writeFileSync(path.join(racine, 'dxgi.dll'), 'faux');
  fs.writeFileSync(path.join(racine, 'reshade.json'), JSON.stringify({ reshadeVersion: pin.version }));
  fs.writeFileSync(path.join(versionDir, 'dxgi.dll'), 'faux');
  fs.writeFileSync(path.join(versionDir, 'ReShade.ini'), '[GENERAL]\r\nPresetPath=.\\avant.ini\r\n');
  fs.writeFileSync(path.join(presetsDir, 'doux.ini'), '; Name: Doux\nTechniques=A@a.fx\n');
  fs.writeFileSync(path.join(racine, 'x.ini'), 'Techniques=Evil@e.fx\n'); // cible de « ../x »
  for (const preset of ['../x', '..\\x', 'inconnu', '__proto__']) {
    assert.strictEqual(shaders.apply(versionDir, racine, presetsDir, { enabled: true, preset }, pin), 'on');
  }
  assert.deepStrictEqual(fs.readdirSync(versionDir).sort(), ['ReShade.ini', 'dxgi.dll']);
  assert.match(fs.readFileSync(path.join(versionDir, 'ReShade.ini'), 'utf8'), /PresetPath=\.\\avant\.ini/);
  // Contre-épreuve : un preset connu est bien appliqué.
  shaders.apply(versionDir, racine, presetsDir, { enabled: true, preset: 'doux' }, pin);
  assert.ok(fs.existsSync(path.join(versionDir, 'BloxPlus-doux.ini')));
  assert.match(fs.readFileSync(path.join(versionDir, 'ReShade.ini'), 'utf8'), /PresetPath=\.\\BloxPlus-doux\.ini/);
});

test('logs : journée du changement d\'heure (25/10/2026, Europe/Paris) = 90 000 s', () => {
  const code = "const l=require(process.argv[1]);const r=l.secondsByDay(new Date(2026,9,25).getTime(),new Date(2026,9,26).getTime());"
    + "console.log(JSON.stringify({off:new Date(2026,9,25,12).getTimezoneOffset(),r}))";
  const out = JSON.parse(execFileSync(process.execPath, ['-e', code, require.resolve('../src/main/lib/logs')], { env: { ...process.env, TZ: 'Europe/Paris' }, encoding: 'utf8' }));
  assert.strictEqual(out.off, -60, 'fuseau Europe/Paris non pris en compte par Node');
  assert.deepStrictEqual(out.r, { '2026-10-25': 90000 });
});
