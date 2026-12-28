// Cœur 3.0, défaut 1 (revue du 2026-11-14) : une dxgi.dll n'est jamais copiée ni laissée active dans Roblox sans
// correspondre à l'empreinte figée. Tout se passe dans des dossiers temporaires, avec de fausses DLL.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const shaders = require('../src/main/lib/shaders');

const BONNE = 'MZ bonne dll';
const PIN = { version: '9.9.9', setupSha256: 'a'.repeat(64), dllSha256: crypto.createHash('sha256').update(BONNE).digest('hex') };
const ON = { enabled: true, preset: null };

// storeDll / versionDll : contenu de dxgi.dll dans le magasin de BloxPlus / dans le dossier de Roblox (null = absente).
function dossiers({ storeDll = null, versionDll = null, storeVersion = PIN.version } = {}) {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-shad-'));
  const d = { version: path.join(racine, 'version'), store: path.join(racine, 'store'), presets: path.join(racine, 'presets') };
  for (const p of Object.values(d)) fs.mkdirSync(p);
  if (storeDll !== null) {
    fs.writeFileSync(path.join(d.store, 'dxgi.dll'), storeDll);
    fs.writeFileSync(path.join(d.store, 'reshade.json'), JSON.stringify({ reshadeVersion: storeVersion }));
    for (const f of shaders.REQUIRED_EFFECTS) {
      const fx = path.join(d.store, 'reshade-shaders', 'Shaders', 'SweetFX', `${f}.fx`);
      fs.mkdirSync(path.dirname(fx), { recursive: true });
      fs.writeFileSync(fx, '');
    }
    fs.writeFileSync(path.join(d.store, 'reshade-shaders', 'Shaders', 'ReShade.fxh'), '');
  }
  if (versionDll !== null) fs.writeFileSync(path.join(d.version, 'dxgi.dll'), versionDll);
  d.dll = () => { try { return fs.readFileSync(path.join(d.version, 'dxgi.dll'), 'utf8'); } catch { return null; } };
  return d;
}

test('DLL du magasin conforme : installée et copiée dans Roblox', () => {
  const d = dossiers({ storeDll: BONNE });
  assert.strictEqual(shaders.status(d.store, {}, PIN).installed, true);
  assert.strictEqual(shaders.apply(d.version, d.store, d.presets, ON, PIN), 'on');
  assert.strictEqual(d.dll(), BONNE);
});

test('DLL du magasin non conforme : « missing », jamais copiée', () => {
  const d = dossiers({ storeDll: 'MZ autre dll' });
  assert.strictEqual(shaders.status(d.store, {}, PIN).installed, false);
  assert.strictEqual(shaders.apply(d.version, d.store, d.presets, ON, PIN), 'missing');
  assert.strictEqual(d.dll(), null);
});

test('DLL conforme mais notée d\'une autre version de ReShade : refusée', () => {
  const d = dossiers({ storeDll: BONNE, storeVersion: '1.0.0' });
  assert.strictEqual(shaders.apply(d.version, d.store, d.presets, ON, PIN), 'missing');
  assert.strictEqual(d.dll(), null);
});

test('empreinte non figée (null) : rien n\'est installé, une DLL déjà présente est mise de côté', () => {
  const d = dossiers({ storeDll: BONNE, versionDll: BONNE });
  const sansEmpreinte = { ...PIN, dllSha256: null };
  assert.strictEqual(shaders.status(d.store, {}, sansEmpreinte).installed, false);
  assert.strictEqual(shaders.apply(d.version, d.store, d.presets, ON, sansEmpreinte), 'missing');
  assert.strictEqual(d.dll(), null);
  assert.ok(fs.existsSync(path.join(d.version, 'dxgi.dll.off')));
});

test('DLL déjà présente dans Roblox et non conforme : remplacée par la bonne, ou mise de côté', () => {
  const avec = dossiers({ storeDll: BONNE, versionDll: 'MZ remplacée' });
  assert.strictEqual(shaders.apply(avec.version, avec.store, avec.presets, ON, PIN), 'on');
  assert.strictEqual(avec.dll(), BONNE);

  const sans = dossiers({ versionDll: 'MZ remplacée' });
  assert.strictEqual(shaders.apply(sans.version, sans.store, sans.presets, ON, PIN), 'missing');
  assert.strictEqual(sans.dll(), null);
});

test('dxgi.dll.off non conforme : jamais réactivée telle quelle', () => {
  const d = dossiers({ storeDll: BONNE });
  fs.writeFileSync(path.join(d.version, 'dxgi.dll.off'), 'MZ remplacée');
  assert.strictEqual(shaders.apply(d.version, d.store, d.presets, ON, PIN), 'on');
  assert.strictEqual(d.dll(), BONNE);
});
