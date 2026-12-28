// Mise à jour automatique (src/main/lib/updater.js) : fausse API GitHub et fausse release locales, sans réseau.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const up = require('../src/main/lib/updater');
const installer = require('../src/main/lib/installer');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const SETUP = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(100000)]);
const net = { allowLocalHttp: true };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bp-upd-'));

let srv;
let apiUrl;
let hits = 0;
let state = {};

test.before(async () => {
  srv = http.createServer((q, res) => {
    hits++;
    const base = `http://127.0.0.1:${srv.address().port}`;
    const rel = (tag, extra = {}) => ({
      tag_name: tag, draft: false, prerelease: false, body: 'Notes ' + tag, html_url: `https://github.com/bibouze/bloxplus-launcher/releases/tag/${tag}`,
      assets: [
        { name: 'BloxPlus-Setup.exe.blockmap', size: 5, browser_download_url: base + '/dl/x.blockmap', digest: 'sha256:' + '0'.repeat(64) },
        { name: `BloxPlus-Setup-${tag.replace(/^v/, '')}.exe`, size: SETUP.length, browser_download_url: base + '/dl/setup', digest: 'sha256:' + sha(SETUP), ...extra },
        { name: 'BloxPlus-portable.exe', size: 3, browser_download_url: base + '/dl/portable', digest: 'sha256:' + '1'.repeat(64) },
      ],
    });
    if (q.url === '/releases/latest') {
      if (state.latest404) { res.statusCode = 404; return res.end('{}'); }
      if (state.latest403) { res.statusCode = 403; return res.end('{}'); }
      return res.end(JSON.stringify({ ...rel(state.latestTag || 'v1.2.0', state.assetExtra), prerelease: !!state.latestPre }));
    }
    if (q.url.startsWith('/releases?')) return res.end(JSON.stringify([{ ...rel('v1.3.0-beta.1'), prerelease: true }, rel('v1.2.0'), { ...rel('v9.9.9'), draft: true }]));
    if (q.url === '/dl/setup') return res.end(state.corrupt ? Buffer.concat([SETUP.subarray(0, 1000), Buffer.from('X'), SETUP.subarray(1001)]) : SETUP);
    if (q.url === '/dl/data') return res.end('contenu roblox');
    res.statusCode = 404; res.end();
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  apiUrl = `http://127.0.0.1:${srv.address().port}/releases`;
});
test.after(() => new Promise((ok) => srv.close(ok)));
test.beforeEach(() => { state = {}; });

const check = (o) => up.check({ apiUrl, net, ...o });

test('compareVersions : semver et préversions', () => {
  const c = up.compareVersions;
  assert.ok(c('1.2.0', '1.1.9') > 0 && c('1.1.0', '1.1.0-beta.1') > 0 && c('1.1.0-beta.2', '1.1.0-beta.1') > 0);
  assert.ok(c('1.1.0-beta.10', '1.1.0-beta.2') > 0 && c('v2.0.0', '1.99.99') > 0 && c('1.0.0', '1.0.0') === 0);
  assert.ok(c('1.1.0-alpha', '1.1.0-beta') < 0 && c('1.1.0-1', '1.1.0-beta') < 0 && c('1.1.0-beta', '1.1.0-beta.1') < 0);
  assert.throws(() => c('abc', '1.0.0'));
});

test('check : version plus récente, notes, lien GitHub et asset avec son digest', async () => {
  const r = await check({ current: '1.1.0-beta.1' });
  assert.ok(r.available);
  assert.strictEqual(r.latest, '1.2.0');
  assert.strictEqual(r.notes, 'Notes v1.2.0');
  assert.strictEqual(r.asset.name, 'BloxPlus-Setup-1.2.0.exe');
  assert.strictEqual(r.asset.sha256, sha(SETUP));
  assert.ok(r.url.startsWith('https://github.com/bibouze/bloxplus-launcher/'));
  assert.ok(!(await check({ current: '1.2.0' })).available);
  assert.ok(!(await check({ current: '1.3.0' })).available);
});

test('check : préversions ignorées sans update.beta, la plus haute avec ; brouillon ignoré', async () => {
  state = { latestTag: 'v2.0.0-rc.1', latestPre: true };
  assert.ok(!(await check({ current: '1.1.0' })).available);
  state = { latestTag: 'v2.0.0-rc.1' }; // préversion non marquée par GitHub : ignorée aussi
  assert.ok(!(await check({ current: '1.1.0' })).available);
  state = {};
  const r = await check({ current: '1.1.0', beta: true });
  assert.ok(r.available);
  assert.strictEqual(r.latest, '1.3.0-beta.1');
});

test('check : 404 = pas de mise à jour ; 403 = message « limite » pour le joueur', async () => {
  state = { latest404: true };
  assert.ok(!(await check({ current: '1.1.0' })).available);
  state = { latest403: true };
  await assert.rejects(check({ current: '1.1.0' }), (e) => /limite/.test(up.friendly(e)));
});

test('check : hôte hors liste et HTTP en clair refusés', async () => {
  await assert.rejects(up.check({ current: '1.0.0', apiUrl: 'https://evil.example.com/releases' }), /non autorisé/);
  await assert.rejects(up.check({ current: '1.0.0', apiUrl }), /non autorisé/); // http local sans allowLocalHttp
});

test('check : digest non sha256 → sha256 null ; nom d\'asset dangereux → pas d\'asset', async () => {
  state = { assetExtra: { digest: 'md5:abc' } };
  assert.strictEqual((await check({ current: '1.1.0' })).asset.sha256, null);
  state = { assetExtra: { name: '../Setup.exe' } };
  assert.strictEqual((await check({ current: '1.1.0' })).asset, null);
});

test('download : fichier vérifié, progression, et reprise sans réseau si déjà vérifié', async () => {
  const info = await check({ current: '1.1.0' });
  const dir = path.join(tmp(), 'update');
  const ev = [];
  const file = await up.download(info.asset, dir, { net, onProgress: (p) => ev.push(p) });
  assert.ok(fs.readFileSync(file).equals(SETUP));
  assert.ok(ev.length >= 2 && ev.at(-1).done === SETUP.length);
  assert.deepStrictEqual(fs.readdirSync(dir), [info.asset.name]);
  const h0 = hits;
  assert.strictEqual(await up.download(info.asset, dir, { net }), file);
  assert.strictEqual(hits, h0);
});

test('download : digest faux, contenu altéré, taille fausse, digest absent, nom dangereux → refus, rien gardé', async () => {
  const info = await check({ current: '1.1.0' });
  const dirs = [1, 2, 3].map((i) => path.join(tmp(), 'd' + i));
  await assert.rejects(up.download({ ...info.asset, sha256: '0'.repeat(64) }, dirs[0], { net }), /empreinte/);
  state = { corrupt: true };
  await assert.rejects(up.download(info.asset, dirs[1], { net }), /empreinte/);
  state = {};
  await assert.rejects(up.download({ ...info.asset, size: info.asset.size + 1 }, dirs[2], { net }), /taille/);
  const big = path.join(tmp(), 'd4'); // fichier plus gros qu'annoncé : coupé en route
  await assert.rejects(up.download({ ...info.asset, size: 100 }, big, { net }), /plus gros que prévu/);
  dirs.push(big);
  for (const d of dirs) assert.deepStrictEqual(fs.readdirSync(d), []);
  await assert.rejects(up.download({ ...info.asset, sha256: null }, tmp(), { net }), /empreinte SHA-256/);
  await assert.rejects(up.download({ ...info.asset, name: '..\\evil.exe' }, tmp(), { net }), /refusé/);
  await assert.rejects(up.download(null, tmp(), { net }), /pas d'installateur/);
});

test('launchInstaller : arguments silencieux ; relance refusée si le fichier change après la vérification', async () => {
  const info = await check({ current: '1.1.0' });
  const file = await up.download(info.asset, path.join(tmp(), 'u'), { net });
  const calls = [];
  const fakeSpawn = (exe, args, opts) => {
    calls.push({ exe, args, opts });
    const ee = new EventEmitter();
    ee.unref = () => {};
    process.nextTick(() => ee.emit('spawn'));
    return ee;
  };
  await up.launchInstaller(file, info.asset, { spawn: fakeSpawn });
  assert.deepStrictEqual(calls[0].args, ['/S', '--updated', '--force-run']);
  assert.strictEqual(calls[0].exe, file);
  assert.ok(calls[0].opts.detached);

  fs.appendFileSync(file, 'x'); // altération entre le téléchargement et le lancement
  await assert.rejects(up.launchInstaller(file, info.asset, { spawn: fakeSpawn }), /taille|empreinte/);
  const altered = Buffer.from(SETUP); // même taille, contenu différent
  altered[500] ^= 0xff;
  fs.writeFileSync(file, altered);
  await assert.rejects(up.launchInstaller(file, info.asset, { spawn: fakeSpawn }), /empreinte/);
  assert.strictEqual(calls.length, 1, 'rien lancé après altération');

  fs.writeFileSync(file, SETUP);
  const failSpawn = () => { const ee = new EventEmitter(); process.nextTick(() => ee.emit('error', new Error('EACCES'))); return ee; };
  await assert.rejects(up.launchInstaller(file, info.asset, { spawn: failSpawn }), /Impossible de lancer/);
  await assert.rejects(up.launchInstaller(path.join(path.dirname(file), 'x.bat'), info.asset, { spawn: fakeSpawn }), /refusé/);
  await assert.rejects(up.launchInstaller(file, null, { spawn: fakeSpawn }), /non vérifié/); // asset obligatoire
  await assert.rejects(up.launchInstaller(file, { ...info.asset, sha256: null }, { spawn: fakeSpawn }), /non vérifié/);
  assert.strictEqual(calls.length, 1, 'rien lancé sans vérification');
});

test('cleanup : ne garde que le fichier demandé', () => {
  const dir = tmp();
  for (const f of ['keep.exe', 'old.exe', 'a.partial']) fs.writeFileSync(path.join(dir, f), 'x');
  up.cleanup(dir, 'keep.exe');
  assert.deepStrictEqual(fs.readdirSync(dir), ['keep.exe']);
  up.cleanup(dir, null);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  assert.doesNotThrow(() => up.cleanup(path.join(dir, 'absent'), null));
});

test('installer.downloadTo : sans `algo`, l\'empreinte MD5 de Roblox est toujours calculée', async () => {
  const url = `http://127.0.0.1:${srv.address().port}/dl/data`;
  const file = path.join(tmp(), 'f');
  const r = await installer.downloadTo(url, file, null, net);
  const expected = crypto.createHash('md5').update('contenu roblox').digest('hex');
  assert.strictEqual(r.md5, expected);
  assert.strictEqual(r.hash, expected);
  const r2 = await installer.downloadTo(url, file, null, { ...net, algo: 'sha256' });
  assert.strictEqual(r2.md5, undefined);
  assert.strictEqual(r2.hash, sha('contenu roblox'));
});

test('installer.install : un MD5 faux du manifeste reste refusé (chemin sans algo)', async () => {
  const body = Buffer.from('faux zip');
  const version = 'version-0123456789abcdef';
  const files = {
    [`/${version}-rbxPkgManifest.txt`]: `v0\r\nRobloxApp.zip\r\n${'f'.repeat(32)}\r\n${body.length}\r\n${body.length}\r\n`,
    [`/${version}-RobloxApp.zip`]: body,
  };
  const s = http.createServer((q, res) => { const b = files[q.url]; if (b === undefined) { res.statusCode = 404; return res.end(); } res.end(b); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  try {
    const versionsDir = tmp();
    await assert.rejects(installer.install(version, { versionsDir, cdn: `http://127.0.0.1:${s.address().port}`, allowLocalHttp: true }), /corrompu/);
    assert.deepStrictEqual(fs.readdirSync(versionsDir), []);
  } finally { await new Promise((ok) => s.close(ok)); }
});
