// Paramètres du launcher : profil, lancement, suivi, mods, apparence, intégration roblox.com.
const ACCENTS = ['#7c5cff', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];

Views.settings = {
  async render(el) {
    const s = App.store;
    const [protocolOn, modFiles] = await Promise.all([bp.protocol.get().catch(() => false), bp.mods.list().catch(() => [])]);
    // playMode remplace hideDuringPlay (CONTRACTS §2.3 bis) : valeur absente = léger, ancien réglage repris tant que Cœur n'a pas migré.
    const mode = s.launch.playMode ?? (s.launch.hideDuringPlay === false || s.launch.minimizeOnLaunch === false ? 'complet' : 'leger');

    el.innerHTML = `
      <div class="view-head"><div><h1>${t('nav.settings')}</h1><p>${t('set.intro')}</p></div></div>

      <div class="grid grid-2">
        <div class="card">
          <div class="card-title"><h2>${icon('users')} ${t('set.profile')}</h2></div>
          <p class="hint">${t('set.profile_hint')}</p>
          <div class="row mt">
            <input class="input" id="uname" value="${esc(s.profile.username || '')}" placeholder="${esc(t('friends.username_ph'))}" style="flex:1">
            <button class="btn primary" id="save-u">${t('set.save')}</button>
            ${s.profile.userId ? `<button class="btn ghost" id="clear-u">${t('set.remove')}</button>` : ''}
          </div>
        </div>

        <div class="card">
          <div class="card-title"><h2>${icon('palette')} ${t('set.appearance')}</h2></div>
          <p class="hint">${t('set.accent')}</p>
          <div class="accent-swatches mt">${ACCENTS.map((c) => `<button data-accent="${c}" class="${c === s.accent ? 'on' : ''}" style="background:${c}" title="${c}" aria-label="${c}"></button>`).join('')}</div>
          <div class="setting" style="margin-top:14px">
            <div class="label"><b>${t('set.language')}</b><span>${t('set.language_hint')}</span></div>
            <select class="select" id="lang" aria-label="${esc(t('set.language'))}">${LANGS.map((l) => `<option value="${l.code}" ${l.code === I18n.code ? 'selected' : ''}>${l.name}</option>`).join('')}</select>
          </div>
          <div class="setting">
            <div class="label"><b>${t('set.theme')}</b><span>${t('set.theme_hint')}</span></div>
            <select class="select" id="theme" aria-label="${esc(t('set.theme'))}">${['system', 'dark', 'light'].map((v) => `<option value="${v}" ${v === (s.appearance?.theme || 'system') ? 'selected' : ''}>${t(`set.theme_${v}`)}</option>`).join('')}</select>
          </div>
        </div>
      </div>

      <div class="grid grid-2 mt">
        <div class="card">
          <div class="card-title"><h2>${icon('window')} ${t('set.launch')}</h2></div>
          ${this.setting('multi', t('home.multi'), t('set.multi_hint'), s.launch.multiInstance)}
          ${this.setting('mods', t('set.mods_apply'), t('set.mods_apply_hint'), s.launch.applyMods)}
          <div class="setting" style="display:block">
            <div class="label"><b>${t('set.play_mode')}</b><span>${t('set.play_mode_hint')}</span></div>
            <div class="row mt" id="play-mode">
              <button type="button" class="chip ${mode === 'leger' ? 'on' : ''}" data-mode="leger">${t('set.mode_light')}</button>
              <button type="button" class="chip ${mode === 'complet' ? 'on' : ''}" data-mode="complet">${t('set.mode_full')}</button>
            </div>
            <p class="hint mt" id="play-mode-hint"></p>
          </div>
          ${this.setting('prio', t('set.prio'), t('set.prio_hint'), s.launch.highPriority)}
        </div>
        <div class="card">
          <div class="card-title"><h2>${icon('bell')} ${t('set.tracking')}</h2></div>
          <div class="notice warn" id="track-hint" hidden>${icon('info')}<div>${t('set.track_hint')}</div></div>
          ${this.setting('overlay', t('set.overlay'), t('set.overlay_hint'), s.overlay.enabled)}
          ${this.setting('region', t('set.region'), t('set.region_hint'), s.notify.serverRegion)}
          ${this.setting('friends', t('set.friends'), t('set.friends_hint'), s.notify.friends)}
          ${this.setting('admin', t('set.admin'), t('set.admin_hint'), s.notify.adminInServer)}
        </div>
      </div>

      <div class="card mt">
        <div class="card-title">
          <h2>${icon('folder')} ${t('set.mods')}</h2>
          <div class="row">
            <button class="btn sm" id="mods-open">${icon('folder')} ${t('set.mods_open')}</button>
            <button class="btn sm danger" id="mods-restore">${t('set.mods_restore')}</button>
          </div>
        </div>
        <p class="hint">${t('set.mods_hint', { sound: '<span class="mono">content\\sounds\\ouch.ogg</span>', cursor: '<span class="mono">content\\textures\\Cursors\\KeyboardMouse\\ArrowCursor.png</span>' })}</p>
        <div class="row wrap mt">${modFiles.length ? modFiles.slice(0, 30).map((f) => `<span class="badge mono">${esc(f)}</span>`).join('') : `<span class="muted small">${t('set.no_mods')}</span>`}</div>
      </div>

      <div class="card mt">
        <div class="card-title"><h2>${icon('globe')} ${t('set.integration')}</h2></div>
        <div class="setting">
          <div class="label"><b>${t('set.proto')}</b><span>${t('set.proto_hint')}</span></div>
          ${toggleHtml('t-proto', protocolOn, t('set.proto'))}
        </div>
      </div>

      <div class="card mt">
        <div class="card-title"><h2>${icon('info')} ${t('set.about')}</h2></div>
        <dl class="hw-list">
          <dt>${t('set.version')}</dt><dd>BloxPlus Launcher ${esc(App.info.version)}</dd>
          <dt>Roblox</dt><dd>${App.info.roblox ? esc(App.info.roblox.name) : t('set.not_installed')}</dd>
          <dt>${t('set.data')}</dt><dd class="mono">${esc(App.info.userData)}</dd>
        </dl>
        <div class="row mt">
          <button class="btn sm" id="gh">${icon('external')} ${t('set.source')}</button>
          <button class="btn sm" id="data">${icon('folder')} ${t('set.open_data')}</button>
          ${bp.roblox.install ? `<button class="btn sm" id="rbx-check">${icon('refresh')} ${t('set.check_rbx')}</button>` : ''}
        </div>
        <p class="hint mt">${t('set.affiliation')}</p>
      </div>`;

    const saveU = () => busy(el.querySelector('#save-u'), async () => {
      const name = el.querySelector('#uname').value.trim();
      if (!name) throw new Error(t('set.enter_name'));
      const u = await Rbx.userByName(name);
      if (!u) throw new Error(t('friends.not_found'));
      await App.setStore('profile', { userId: u.id, username: u.name, displayName: u.displayName });
      App.renderProfile();
      toast(t('set.profile_saved', { name: u.displayName }), 'ok');
      App.go('settings');
    });
    el.querySelector('#save-u').addEventListener('click', saveU);
    el.querySelector('#uname').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveU(); });
    el.querySelector('#clear-u')?.addEventListener('click', async () => {
      await App.setStore('profile', { userId: null, username: null, displayName: null });
      App.renderProfile();
      App.go('settings');
    });
    // Changement de langue immédiat : App.setLanguage enregistre le réglage puis redessine tout (y compris cette vue).
    el.querySelector('#lang').addEventListener('change', (e) => busy(null, () => App.setLanguage(e.target.value)));
    // Thème : le principal règle nativeTheme.themeSource, la page suit prefers-color-scheme sans rechargement (§5.4).
    el.querySelector('#theme').addEventListener('change', (e) => busy(null, () => App.setStore('appearance.theme', e.target.value)));
    el.querySelectorAll('[data-accent]').forEach((b) => b.addEventListener('click', async () => {
      await App.setStore('accent', b.dataset.accent);
      App.applyAccent(b.dataset.accent);
      el.querySelectorAll('[data-accent]').forEach((x) => x.classList.toggle('on', x === b));
    }));

    const bind = (id, key, after) => el.querySelector(`#t-${id}`).addEventListener('change', async (e) => {
      await App.setStore(key, e.target.checked);
      after?.(e.target.checked);
    });
    bind('multi', 'launch.multiInstance', (on) => toast(on ? t('set.multi_on') : t('set.multi_off')));
    bind('mods', 'launch.applyMods');
    const MODE_HINT = { leger: t('set.mode_light_hint'), complet: t('set.mode_full_hint') };
    const showMode = (m) => {
      el.querySelector('#play-mode-hint').textContent = MODE_HINT[m];
      el.querySelector('#track-hint').hidden = m !== 'leger';
    };
    showMode(mode);
    el.querySelectorAll('[data-mode]').forEach((c) => c.addEventListener('click', async () => {
      await App.setStore('launch.playMode', c.dataset.mode);
      el.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === c));
      showMode(c.dataset.mode);
    }));
    bind('prio', 'launch.highPriority');
    bind('overlay', 'overlay.enabled');
    bind('region', 'notify.serverRegion');
    bind('friends', 'notify.friends');
    bind('admin', 'notify.adminInServer');

    el.querySelector('#mods-open').addEventListener('click', () => bp.mods.open());
    el.querySelector('#mods-restore').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const n = await bp.mods.restore();
      toast(n ? t('set.restored', { n }) : t('set.no_mod_to_remove'), 'ok');
    }));
    el.querySelector('#t-proto').addEventListener('change', (e) => busy(null, async () => {
      const on = await bp.protocol.set(e.target.checked);
      e.target.checked = on;
      toast(on ? t('set.proto_on') : t('set.proto_off'), 'ok');
    }));
    el.querySelector('#gh').addEventListener('click', () => bp.open('https://github.com/bibouze/bloxplus-launcher'));
    el.querySelector('#data').addEventListener('click', () => bp.openPath(App.info.userData));
    // Force la vérification / mise à jour de Roblox (canal roblox:install, Cœur 1.2) ; la progression s'affiche dans le bandeau.
    el.querySelector('#rbx-check')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const r = await bp.roblox.install();
      App.info = await bp.info();
      toast(r.updated ? t('set.rbx_updated', { version: r.version }) : t('set.rbx_uptodate'), 'ok');
    }));
  },

  setting(id, title, desc, checked) {
    return `<div class="setting"><div class="label"><b>${title}</b><span>${desc}</span></div>${toggleHtml('t-' + id, checked, title)}</div>`;
  },
};
