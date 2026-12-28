// Adaptateur macOS (CONTRACTS §5.1, D16) — NON VÉRIFIÉ (pas de Mac sur ce poste).
// Client officiel installé par l'utilisateur (BloxPlus ne l'installe pas), lancé par son protocole ; BloxPlus ne prend
// pas l'association roblox:// au client officiel.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run, spawnDetached } = require('../system');

const appDirs = (home = os.homedir()) => ['/Applications/Roblox.app', path.join(home, 'Applications', 'Roblox.app')];

// Info.plist au format XML (celui de Roblox) ; un plist binaire n'est pas lu (version null).
function plistVersion(file) {
  try {
    const xml = fs.readFileSync(file, 'utf8');
    const m = xml.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]{1,64})<\/string>/);
    return m ? m[1].trim() : null;
  } catch { return null; }
}

async function detectRoblox(_prefer, opts = {}) {
  const dir = appDirs(opts.home).find((d) => fs.existsSync(d));
  if (!dir) return { installed: false, version: null, path: null, via: null };
  return { installed: true, version: plistVersion(path.join(dir, 'Contents', 'Info.plist')), path: dir, via: 'official' };
}

/** Lien roblox:// confié au client officiel par `open` ; sans lien, l'application s'ouvre. */
async function launch(uri) {
  if (uri) {
    if (!/^roblox(-player)?:/i.test(uri)) throw new Error('Lien de lancement invalide');
    return spawnDetached('open', [uri]);
  }
  const r = await detectRoblox();
  if (!r.installed) throw new Error("Roblox n'est pas installé : installez-le depuis roblox.com.");
  return spawnDetached('open', ['-a', r.path]);
}

async function isRobloxRunning() {
  return (await run('pgrep', ['-x', 'RobloxPlayer'])).ok;
}

async function registerProtocol() {
  return false; // le client officiel garde roblox://
}

function paths(userData = null) {
  return { roblox: appDirs().find((d) => fs.existsSync(d)) || appDirs()[0], logs: path.join(os.homedir(), 'Library', 'Logs', 'Roblox'), userData };
}

module.exports = { detectRoblox, launch, isRobloxRunning, registerProtocol, paths, plistVersion };
