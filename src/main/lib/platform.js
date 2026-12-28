// Plateforme (CONTRACTS §5.1, D16) : quel OS, ce que BloxPlus peut y faire, et l'adaptateur Roblox de cet OS.
// Le comportement Windows ne change pas ; macOS, Linux et ChromeOS ne sont pas essayés sur ce poste (« non vérifié »).
const fs = require('fs');
const os = require('os');

/** OS au sens de BloxPlus. ChromeOS = Linux (Crostini) avec un repère propre à ChromeOS. */
function detectOs(platform = process.platform, exists = fs.existsSync) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  if (platform === 'linux') return exists('/dev/.cros_milestone') || exists('/opt/google/cros-containers') ? 'chromeos' : 'linux';
  return platform; // autre Unix : aucune capacité (voir capabilities)
}

// Windows 11 = build ≥ 22000 (os.release() = « 10.0.<build> »).
function windowsName(release) {
  const build = Number(String(release).split('.')[2]);
  return Number.isFinite(build) && build >= 22000 ? 'Windows 11' : 'Windows 10';
}

/**
 * → { os, name, release, arch, portable }.
 * opts (essais seulement) : { platform, release, arch, env, exists }.
 */
function info(opts = {}) {
  const env = opts.env || process.env;
  const kind = detectOs(opts.platform || process.platform, opts.exists || fs.existsSync);
  const release = opts.release || os.release();
  const names = { windows: windowsName(release), macos: 'macOS', linux: 'Linux', chromeos: 'ChromeOS' };
  return {
    os: kind,
    name: names[kind] || kind,
    release,
    arch: opts.arch || process.arch,
    // Version portable de Windows (electron-builder) ou AppImage (Linux) : pas d'installation, pas de mise à jour seule.
    portable: !!(env.PORTABLE_EXECUTABLE_DIR || env.APPIMAGE),
  };
}

const yes = { ok: true };
const no = (reason) => ({ ok: false, reason });

/**
 * → { <fonction>: { ok, reason? } } ; reason = clé de traduction (src/locales, préfixe main.platform.*).
 */
function capabilities(i = info()) {
  const winOnly = no('main.platform.windows_only');
  const caps = {
    installRoblox: winOnly,
    launchRoblox: no('main.platform.unsupported_os'),
    protocol: winOnly,
    lightMode: winOnly, // gardien.exe
    shaders: winOnly, // ReShade (dxgi.dll)
    fastFlags: winOnly, // ClientAppSettings.json dans la version installée
    discord: no('main.platform.discord_unavailable'), // aucune intégration Discord pour l'instant
    autoUpdate: winOnly, // installateur NSIS (*Setup*.exe)
    verifyFiles: winOnly, // manifeste du CDN de Roblox (installation faite par BloxPlus)
  };
  if (i.os === 'windows') {
    Object.assign(caps, { installRoblox: yes, launchRoblox: yes, protocol: yes, lightMode: yes, shaders: yes, fastFlags: yes, verifyFiles: yes });
    caps.autoUpdate = i.portable ? no('main.platform.portable_update') : yes;
  } else if (i.os === 'macos') {
    caps.installRoblox = no('main.platform.macos_official'); // le client officiel, installé par l'utilisateur
    caps.launchRoblox = yes; // par son protocole
    caps.protocol = no('main.platform.macos_official');
  } else if (i.os === 'linux') {
    caps.installRoblox = no('main.platform.linux_sober'); // Sober, non officiel, jamais installé par BloxPlus
    caps.launchRoblox = yes; // par Sober (flatpak)
  } else if (i.os === 'chromeos') {
    caps.installRoblox = no('main.platform.chromeos_playstore');
    caps.launchRoblox = no('main.platform.chromeos_playstore');
  }
  return caps;
}

/** Adaptateur Roblox de l'OS : detectRoblox, launch, isRobloxRunning, registerProtocol, paths. */
function adapter(i = info()) {
  if (i.os === 'windows') return require('./platforms/windows');
  if (i.os === 'macos') return require('./platforms/macos');
  return require('./platforms/linux').create({ chromeos: i.os === 'chromeos' });
}

module.exports = { detectOs, info, capabilities, adapter };
