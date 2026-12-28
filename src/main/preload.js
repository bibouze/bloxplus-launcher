// Pont sécurisé entre la page et le processus principal.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('bp', {
  info: invoke('app:info'),
  system: { info: invoke('system:info') }, // plateforme, capacités, Roblox détecté (CONTRACTS §5.1)
  win: { minimize: invoke('win:minimize'), maximize: invoke('win:maximize'), close: invoke('win:close') },
  open: invoke('shell:open'),
  openPath: invoke('shell:openPath'),
  store: { get: invoke('store:get'), set: invoke('store:set') },
  api: invoke('api:request'),
  roblox: { launch: invoke('roblox:launch'), install: invoke('roblox:install'), state: invoke('roblox:state') },
  fflags: { get: invoke('fflags:get'), set: invoke('fflags:set') },
  optimizer: {
    detect: invoke('optimizer:detect'),
    presets: invoke('optimizer:presets'),
    gameSettings: invoke('optimizer:gameSettings'),
    apply: invoke('optimizer:apply'),
    setFpsLimit: invoke('optimizer:setFpsLimit'),
    tweaks: invoke('optimizer:tweaks'),
    setTweak: invoke('optimizer:setTweak'),
    clean: invoke('optimizer:clean'),
  },
  mods: { list: invoke('mods:list'), open: invoke('mods:open'), restore: invoke('mods:restore') },
  shaders: { status: invoke('shaders:status'), presets: invoke('shaders:presets'), set: invoke('shaders:set') },
  history: { list: invoke('history:list'), clear: invoke('history:clear') },
  favorites: { list: invoke('favorites:list'), toggle: invoke('favorites:toggle') },
  update: { check: invoke('update:check'), install: invoke('update:install') },
  protocol: { get: invoke('protocol:get'), set: invoke('protocol:set') },
  playtime: invoke('playtime:get'),
  on: (channel, fn) => {
    if (!['tracker:event', 'win:state', 'overlay:update', 'roblox:progress', 'shaders:progress', 'update:progress'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
});
