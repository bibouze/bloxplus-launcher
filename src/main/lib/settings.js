// Réglages que la page peut modifier par store:set (CONTRACTS §5.0) : liste complète des clés, chacune avec sa
// validation. Tout le reste est refusé (favoris : bp.favorites.* ; shaders : shaders:set ; FastFlags : fflags:set).
const LANGUAGES = ['fr', 'en', 'es', 'zh-CN']; // src/locales/<code>.json

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Copie des seules propriétés propres de `o` dans un objet sans prototype : une option absente reste absente,
// même si Object.prototype a été pollué ailleurs.
const own = (o) => Object.assign(Object.create(null), o && typeof o === 'object' ? o : {});

const refuse = (key) => { throw new Error(`Valeur refusée pour le réglage ${key}.`); };
const bool = (v, key) => (typeof v === 'boolean' ? v : refuse(key));
const oneOf = (...values) => (v, key) => (values.includes(v) ? v : refuse(key));
const idOrNull = (v, key) => (v === null || (Number.isSafeInteger(v) && v > 0) ? v : refuse(key));
const textOrNull = (v, key) => (v === null || (typeof v === 'string' && v.length <= 100) ? v : refuse(key));

const WRITABLE = {
  'launch.multiInstance': bool,
  'launch.applyMods': bool,
  'launch.highPriority': bool,
  'launch.playMode': oneOf('leger', 'complet'),
  'overlay.enabled': bool,
  'notify.friends': bool,
  'notify.serverRegion': bool,
  'notify.adminInServer': bool,
  'notifications.updates': bool,
  'notifications.errors': bool,
  'notifications.friends': bool,
  'update.auto': bool,
  'update.beta': bool,
  'appearance.theme': oneOf('system', 'dark', 'light'),
  language: (v) => (LANGUAGES.includes(v) ? v : (() => { throw new Error('Langue non prise en charge.'); })()),
  accent: (v, key) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : refuse(key)),
  profile: (v, key) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) refuse(key);
    const o = own(v);
    return { userId: idOrNull(o.userId ?? null, key), username: textOrNull(o.username ?? null, key), displayName: textOrNull(o.displayName ?? null, key) };
  },
  adminWatch: (v, key) => {
    const ids = v && typeof v === 'object' ? own(v).ids : null;
    if (!Array.isArray(ids) || ids.length > 500 || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) refuse(key);
    return { ids: [...ids] };
  },
};

/** Clé et valeur reçues de la page → valeur propre à enregistrer, ou une erreur en français. */
function validate(key, value) {
  if (typeof key !== 'string' || !Object.hasOwn(WRITABLE, key)) throw new Error('Clé non modifiable');
  return WRITABLE[key](value, key);
}

module.exports = { LANGUAGES, FORBIDDEN_KEYS, WRITABLE, own, validate };
