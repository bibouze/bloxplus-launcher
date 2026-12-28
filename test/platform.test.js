// Cœur 3.1 (CONTRACTS §5.1) : détection de l'OS, capacités, adaptateurs Linux/ChromeOS et macOS, tout simulé
// (aucun vrai flatpak, open ni Roblox).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const platform = require('../src/main/lib/platform');
const linux = require('../src/main/lib/platforms/linux');
const macos = require('../src/main/lib/platforms/macos');

const rien = () => false;
const info = (o) => platform.info({ arch: 'x64', env: {}, exists: rien, ...o });

test('info : Windows 10 / 11, macOS, Linux, ChromeOS, portable', () => {
  assert.strictEqual(info({ platform: 'win32', release: '10.0.19045' }).name, 'Windows 10');
  assert.strictEqual(info({ platform: 'win32', release: '10.0.22000' }).name, 'Windows 11');
  assert.strictEqual(info({ platform: 'win32', release: '10.0.26100' }).os, 'windows');
  assert.strictEqual(info({ platform: 'darwin', release: '24.0.0' }).os, 'macos');
  assert.strictEqual(info({ platform: 'linux', release: '6.1' }).os, 'linux');
  for (const repere of ['/dev/.cros_milestone', '/opt/google/cros-containers']) {
    assert.strictEqual(info({ platform: 'linux', release: '6.1', exists: (p) => p === repere }).os, 'chromeos', repere);
  }
  assert.strictEqual(info({ platform: 'win32', release: '10.0.22000' }).portable, false);
  assert.strictEqual(info({ platform: 'win32', release: '10.0.22000', env: { PORTABLE_EXECUTABLE_DIR: 'C:\\x' } }).portable, true);
  assert.strictEqual(info({ platform: 'linux', release: '6.1', env: { APPIMAGE: '/tmp/a.AppImage' } }).portable, true);
});

test('capabilities : Windows tout sauf Discord ; autoUpdate faux en portable', () => {
  const c = platform.capabilities(info({ platform: 'win32', release: '10.0.22000' }));
  for (const [k, v] of Object.entries(c)) assert.strictEqual(v.ok, k !== 'discord', k);
  const p = platform.capabilities(info({ platform: 'win32', release: '10.0.22000', env: { PORTABLE_EXECUTABLE_DIR: 'C:\\x' } }));
  assert.deepStrictEqual(p.autoUpdate, { ok: false, reason: 'main.platform.portable_update' });
  assert.strictEqual(p.installRoblox.ok, true);
});

test('capabilities : macOS et Linux → seul launchRoblox ; ChromeOS → rien (Play Store)', () => {
  for (const pf of ['darwin', 'linux']) {
    const c = platform.capabilities(info({ platform: pf, release: '1' }));
    assert.deepStrictEqual(Object.keys(c).filter((k) => c[k].ok), ['launchRoblox'], pf);
    for (const v of Object.values(c)) if (!v.ok) assert.match(v.reason, /^main\.platform\./);
  }
  const cr = platform.capabilities(info({ platform: 'linux', release: '1', exists: (p) => p === '/dev/.cros_milestone' }));
  assert.deepStrictEqual(Object.keys(cr).filter((k) => cr[k].ok), []);
  assert.strictEqual(cr.launchRoblox.reason, 'main.platform.chromeos_playstore');
});

test('linux : Sober détecté par flatpak info, lien invalide et Sober absent refusés sans lancement', async () => {
  const appels = [];
  const spawnFn = (...a) => { appels.push(a); return { pid: 1 }; };
  const present = linux.create({ runFn: async () => ({ ok: true, stdout: 'Ref: app/org.vinegarhq.Sober\n     Version: 1.2.3\n' }), spawnFn });
  const d = await present.detectRoblox();
  assert.strictEqual(d.installed, true);
  assert.strictEqual(d.version, '1.2.3');
  assert.strictEqual(d.via, 'sober');
  for (const mauvais of ['http://x', 'javascript:alert(1)', 'file:///etc/passwd', '--help']) {
    await assert.rejects(present.launch(mauvais), /Lien de lancement invalide/, mauvais);
  }
  assert.strictEqual(appels.length, 0);
  await present.launch('roblox://placeId=1');
  assert.deepStrictEqual(appels, [['flatpak', ['run', 'org.vinegarhq.Sober', 'roblox://placeId=1']]]);

  const absent = linux.create({ runFn: async () => ({ ok: false, stdout: '' }), spawnFn });
  assert.strictEqual((await absent.detectRoblox()).installed, false);
  await assert.rejects(absent.launch('roblox://placeId=1'), /Sober/);
  assert.strictEqual(appels.length, 1);
});

test('chromeos : jamais de lancement, détection = playstore, aucune commande lancée', async () => {
  const appels = [];
  const a = linux.create({ chromeos: true, runFn: async (...x) => { appels.push(x); return { ok: true, stdout: '' }; }, spawnFn: (...x) => { appels.push(x); } });
  assert.strictEqual((await a.detectRoblox()).via, 'playstore');
  await assert.rejects(a.launch('roblox://placeId=1'), /Google Play/);
  assert.strictEqual(await a.isRobloxRunning(), false);
  assert.strictEqual(a.paths().roblox, null);
  assert.deepStrictEqual(appels, []);
});

test('macos : plistVersion et detectRoblox sur un faux Roblox.app ; lien javascript: refusé', { skip: fs.existsSync('/Applications/Roblox.app') && 'vrai Roblox.app présent' }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-mac-'));
  const contents = path.join(home, 'Applications', 'Roblox.app', 'Contents');
  fs.mkdirSync(contents, { recursive: true });
  const plist = path.join(contents, 'Info.plist');
  fs.writeFileSync(plist, '<?xml version="1.0"?><plist><dict><key>CFBundleName</key><string>Roblox</string>\n<key>CFBundleShortVersionString</key>\n  <string>0.650.1</string></dict></plist>');
  assert.strictEqual(macos.plistVersion(plist), '0.650.1');
  assert.strictEqual(macos.plistVersion(path.join(home, 'absent.plist')), null);
  const d = await macos.detectRoblox(null, { home });
  assert.deepStrictEqual(d, { installed: true, version: '0.650.1', path: path.join(home, 'Applications', 'Roblox.app'), via: 'official' });
  const vide = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-mac-'));
  assert.strictEqual((await macos.detectRoblox(null, { home: vide })).installed, false);
  for (const mauvais of ['javascript:x', 'http://x', '-a /Applications/Calculator.app']) {
    await assert.rejects(macos.launch(mauvais), /Lien de lancement invalide/, mauvais);
  }
});
