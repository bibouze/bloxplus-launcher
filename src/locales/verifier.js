// Vérifie les fichiers de langue : mêmes clés partout, mêmes {variables}, aucune valeur vide,
// et chaque t('clé') du code existe. Usage : node src/locales/verifier.js (code de sortie 1 en cas de problème).
// Réutilisable par un test : require('./verifier').verifier() renvoie la liste des problèmes.
const fs = require('fs');
const path = require('path');

const LANGUES = ['fr', 'en', 'es', 'zh-CN'];
const DOSSIERS_CODE = ['../renderer', '../overlay'];

const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

function fichiersCode(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) fichiersCode(p, out);
    else if (/\.(js|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

function verifier() {
  const pb = [];
  const textes = {};
  for (const l of LANGUES) textes[l] = JSON.parse(fs.readFileSync(path.join(__dirname, `${l}.json`), 'utf8'));
  const ref = textes.fr;

  for (const l of LANGUES.slice(1)) {
    for (const k of Object.keys(ref)) {
      if (!(k in textes[l])) pb.push(`${l}: clé manquante « ${k} »`);
      else if (vars(textes[l][k]) !== vars(ref[k])) pb.push(`${l}: variables différentes pour « ${k} » (${vars(textes[l][k])} ≠ ${vars(ref[k])})`);
    }
    for (const k of Object.keys(textes[l])) if (!(k in ref)) pb.push(`${l}: clé en trop « ${k} »`);
  }
  for (const l of LANGUES) {
    for (const [k, v] of Object.entries(textes[l])) if (typeof v !== 'string' || !v.trim()) pb.push(`${l}: valeur vide pour « ${k} »`);
  }
  for (const k of Object.keys(textes['zh-CN'])) {
    if (!/[一-鿿]/.test(textes['zh-CN'][k]) && !/^(nav\.launcher|sh\.2-vibrant|opt\.(textures|normal)|home\.multi|app\.rbx_working)$/.test(k) && /[a-z]{5}/i.test(textes['zh-CN'][k]) && textes['zh-CN'][k] === textes.en[k]) {
      pb.push(`zh-CN: « ${k} » n'est pas traduit`);
    }
  }

  // Les clés utilisées dans le code doivent exister (les clés construites, comme t(`preset.${id}`), sont ignorées).
  for (const d of DOSSIERS_CODE) {
    for (const f of fichiersCode(path.join(__dirname, d))) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/\b(?:t|tOr)\(\s*'([\w.-]+)'/g)) {
        if (!(m[1] in ref)) pb.push(`${path.relative(path.join(__dirname, '..'), f)}: clé inconnue « ${m[1]} »`);
      }
    }
  }
  return pb;
}

module.exports = { verifier, LANGUES };

if (require.main === module) {
  const pb = verifier();
  if (pb.length) {
    console.error(pb.join('\n'));
    console.error(`${pb.length} problème(s).`);
    process.exit(1);
  }
  const n = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, 'fr.json'), 'utf8'))).length;
  console.log(`OK : ${n} clés identiques dans ${LANGUES.join(', ')}, toutes les clés du code existent.`);
}
