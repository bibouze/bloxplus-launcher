// Adaptateur Windows (CONTRACTS §5.1) : le code Windows existant (paths, system, protocol), regroupé sans changement
// de comportement. BloxPlus installe Roblox lui-même (lib/installer.js) ; le launcher officiel garde son dossier.
const paths = require('../paths');
const { pidsOf, spawnDetached } = require('../system');
const protocol = require('../protocol');

const PLAYER = 'RobloxPlayerBeta.exe';

/** prefer = nom de la version courante (store.roblox.latest). */
async function detectRoblox(prefer) {
  const v = paths.findPlayerVersionDir(prefer);
  if (!v) return { installed: false, version: null, path: null, via: null };
  return { installed: true, version: v.name, path: v.dir, via: v.managedByBloxPlus ? 'bloxplus' : 'official' };
}

/** version = résultat de findPlayerVersionDir (exe, dir) ; sans lien, Roblox s'ouvre sur son accueil (--app). */
async function launch(uri, version) {
  const v = version || paths.findPlayerVersionDir();
  if (!v) throw new Error('Roblox est introuvable.');
  return spawnDetached(v.exe, uri ? [uri] : ['--app'], { cwd: v.dir });
}

async function isRobloxRunning() {
  return (await pidsOf(PLAYER)).length > 0;
}

async function registerProtocol(store) {
  if (!(await protocol.isRegistered())) await protocol.register(store);
  return protocol.isRegistered();
}

function paths_(userData = null) {
  return { roblox: paths.robloxRoot, logs: paths.logsDir, userData };
}

module.exports = { PLAYER, detectRoblox, launch, isRobloxRunning, registerProtocol, paths: paths_ };
