// Stockage JSON simple dans le dossier userData de l'application.
const fs = require('fs');
const path = require('path');
const { FORBIDDEN_KEYS } = require('./settings');

class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.defaults = defaults;
    this.data = this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return deepMerge(structuredClone(this.defaults), raw);
    } catch {
      return structuredClone(this.defaults);
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  get(key) {
    return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), this.data);
  }

  // Chemin pointé (« launch.playMode ») ; __proto__ / constructor / prototype refusés, seules les propriétés propres
  // sont suivies (jamais la chaîne des prototypes : CONTRACTS §5.0).
  set(key, value) {
    const parts = String(key).split('.');
    if (parts.some((k) => !k || FORBIDDEN_KEYS.has(k))) throw new Error('Clé non modifiable');
    let o = this.data;
    for (const k of parts.slice(0, -1)) {
      if (!Object.hasOwn(o, k) || !o[k] || typeof o[k] !== 'object') o[k] = {};
      o = o[k];
    }
    o[parts.at(-1)] = value;
    this.save();
  }
}

function deepMerge(base, extra) {
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (FORBIDDEN_KEYS.has(k)) continue; // fichier modifié à la main : jamais de prototype remplacé
    const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    if (Object.hasOwn(base, k) && isObj(base[k])) {
      // Valeur par défaut de type objet : remplacée seulement par un objet (`"launch": 5` ne casse pas le démarrage).
      if (isObj(v)) base[k] = deepMerge(base[k], v);
    } else {
      base[k] = v;
    }
  }
  return base;
}

module.exports = { JsonStore };
