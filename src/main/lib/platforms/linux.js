// Adaptateur Linux et ChromeOS (CONTRACTS §5.1, D16) — NON VÉRIFIÉ (pas de Linux sur ce poste).
// Linux : Roblox n'existe pas nativement ; le lancement est délégué à Sober (flatpak org.vinegarhq.Sober), client
// non officiel, signalé comme tel et jamais installé par BloxPlus. ChromeOS : Roblox s'installe par Google Play ;
// BloxPlus ne le lance pas (capabilities.launchRoblox faux) et l'interface propose le lien.
const os = require('os');
const path = require('path');
const { run, spawnDetached } = require('../system');

const SOBER = 'org.vinegarhq.Sober';
const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.roblox.client';

function create({ chromeos = false, runFn = run, spawnFn = spawnDetached } = {}) {
  async function detectRoblox() {
    if (chromeos) return { installed: false, version: null, path: null, via: 'playstore' }; // invisible depuis Linux
    const r = await runFn('flatpak', ['info', SOBER]);
    if (!r.ok) return { installed: false, version: null, path: null, via: null };
    const m = r.stdout.match(/^\s*Version:\s*(\S+)/m);
    return { installed: true, version: m ? m[1] : null, path: path.join(os.homedir(), '.var', 'app', SOBER), via: 'sober' };
  }

  async function launch(uri) {
    if (chromeos) throw new Error("Sur ChromeOS, Roblox s'installe et se lance depuis Google Play.");
    if (uri && !/^roblox(-player)?:/i.test(uri)) throw new Error('Lien de lancement invalide');
    if (!(await detectRoblox()).installed) throw new Error("Sober (client Roblox non officiel) n'est pas installé.");
    return spawnFn('flatpak', ['run', SOBER, ...(uri ? [uri] : [])]);
  }

  async function isRobloxRunning() {
    if (chromeos) return false;
    return (await runFn('pgrep', ['-f', SOBER])).ok;
  }

  async function registerProtocol() {
    return false; // Sober gère lui-même roblox:// (non pris en charge par BloxPlus)
  }

  function paths(userData = null) {
    const base = path.join(os.homedir(), '.var', 'app', SOBER);
    return { roblox: chromeos ? null : base, logs: chromeos ? null : path.join(base, 'data', 'sober', 'sober_logs'), userData };
  }

  return { SOBER, PLAY_STORE_URL, detectRoblox, launch, isRobloxRunning, registerProtocol, paths };
}

module.exports = { create, SOBER, PLAY_STORE_URL };
