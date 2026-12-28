// Réglages modifiables par la page (lib/settings) et garde contre la pollution de prototype (lib/store).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validate, own, LANGUAGES } = require('../src/main/lib/settings');
const { JsonStore } = require('../src/main/lib/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bp-set-'));
const propre = () => {
  assert.strictEqual(({}).apiUrl, undefined);
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(Object.prototype, 'apiUrl'), false);
};

test('validate : refuse __proto__, constructor, prototype, clé inconnue ou non chaîne', () => {
  for (const k of ['launch.__proto__.apiUrl', '__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty',
    'launch', 'launch.inconnu', 'apiUrl', '', 1, null, undefined, ['language']]) {
    assert.throws(() => validate(k, true), /Clé non modifiable/, String(k));
  }
  propre();
});

test('validate : booléens et listes fermées', () => {
  assert.strictEqual(validate('launch.multiInstance', true), true);
  assert.strictEqual(validate('update.beta', false), false);
  assert.throws(() => validate('launch.multiInstance', 'true'), /Valeur refusée/);
  assert.throws(() => validate('overlay.enabled', 1), /Valeur refusée/);
  assert.strictEqual(validate('launch.playMode', 'leger'), 'leger');
  assert.throws(() => validate('launch.playMode', 'turbo'), /Valeur refusée/);
  for (const t of ['system', 'dark', 'light']) assert.strictEqual(validate('appearance.theme', t), t);
  assert.throws(() => validate('appearance.theme', 'rose'), /Valeur refusée/);
  assert.strictEqual(validate('accent', '#1a2B3c'), '#1a2B3c');
  for (const a of ['red', '#fff', '#12345g', 'url(x)']) assert.throws(() => validate('accent', a), /Valeur refusée/);
});

test('validate : language n\'accepte que fr, en, es, zh-CN', () => {
  assert.deepStrictEqual([...LANGUAGES].sort(), ['en', 'es', 'fr', 'zh-CN']);
  for (const l of LANGUAGES) assert.strictEqual(validate('language', l), l);
  for (const l of ['de', 'FR', 'zh', 'zh-cn', '', null, 'fr ', '__proto__']) {
    assert.throws(() => validate('language', l), /Langue non prise en charge/, String(l));
  }
});

test('validate : profile et adminWatch sont nettoyés ou refusés', () => {
  const p = validate('profile', { userId: 42, username: 'Bob', displayName: 'Bobby', extra: 'x' });
  assert.strictEqual(p.userId, 42);
  assert.strictEqual(p.username, 'Bob');
  assert.strictEqual('extra' in p, false);
  assert.throws(() => validate('profile', 'Bob'));
  assert.throws(() => validate('profile', { userId: -1, username: 'Bob' }));
  assert.throws(() => validate('profile', { userId: 1, username: 'x'.repeat(101) }));
  assert.deepStrictEqual(validate('adminWatch', { ids: [1, 2] }).ids, [1, 2]);
  assert.throws(() => validate('adminWatch', { ids: [0] }));
  assert.throws(() => validate('adminWatch', { ids: ['1; rm'] }));
  assert.throws(() => validate('adminWatch', { ids: Array.from({ length: 501 }, (_, i) => i + 1) }));
});

test('own : copie les seules propriétés propres, ignore un prototype pollué', () => {
  const o = Object.create({ apiUrl: 'https://evil.example' });
  o.current = '1.0.0';
  const c = own(o);
  assert.strictEqual(c.current, '1.0.0');
  assert.strictEqual(c.apiUrl, undefined);
  assert.strictEqual(Object.getPrototypeOf(c), null);
  assert.doesNotThrow(() => own(undefined));
});

test('JsonStore.set : refuse __proto__, constructor, prototype ; Object.prototype intact', () => {
  const s = new JsonStore(path.join(tmp(), 's.json'), { launch: { applyMods: true } });
  for (const k of ['launch.__proto__.apiUrl', '__proto__.apiUrl', 'constructor.prototype.apiUrl', 'a.prototype', 'constructor', 'a..b', '']) {
    assert.throws(() => s.set(k, 'https://evil.example'), /Clé non modifiable/, k);
  }
  propre();
  assert.strictEqual(s.data.launch.applyMods, true);
  // Une propriété héritée (toString) n'est pas suivie : remplacée par un objet propre.
  s.set('launch.toString.x', 1);
  assert.strictEqual(typeof Object.prototype.toString, 'function');
  propre();
});

test('JsonStore : un fichier contenant "__proto__" ne pollue rien', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, '{"__proto__":{"polluted":1},"launch":{"__proto__":{"apiUrl":"x"},"constructor":{"prototype":{"polluted":2}},"applyMods":false}}');
  const s = new JsonStore(f, { launch: { applyMods: true } });
  propre();
  assert.strictEqual(s.data.polluted, undefined);
  assert.strictEqual(s.data.launch.apiUrl, undefined);
  assert.strictEqual(s.data.launch.applyMods, false);
  assert.strictEqual(Object.getPrototypeOf(s.data.launch) === null || Object.getPrototypeOf(s.data.launch) === Object.prototype, true);
});
