// Démarrage, navigation et état global.
const NAV = [
  { section: 'nav.play' },
  { id: 'home', label: 'nav.home', icon: 'home' },
  { id: 'games', label: 'nav.games', icon: 'games' },
  { id: 'friends', label: 'nav.friends', icon: 'friends' },
  { id: 'admins', label: 'nav.admins', icon: 'shield' },
  { section: 'nav.improve' },
  { id: 'optimize', label: 'nav.optimize', icon: 'gauge' },
  { id: 'shaders', label: 'nav.shaders', icon: 'palette' },
  { section: 'nav.launcher' },
  { id: 'settings', label: 'nav.settings', icon: 'settings' },
];

const App = {
  current: null,
  store: null,
  info: null,
  state: { running: false, instances: 0, sessionSeconds: 0, current: null },
  sessionTimer: null,

  async init() {
    [this.store, this.info, this.state] = await Promise.all([bp.store.get(), bp.info(), bp.roblox.state()]);
    await loadLocale(this.store.language || systemLang());
    this.applyStaticTexts();
    this.applyAccent(this.store.accent);
    this.renderNav();
    this.renderProfile();
    this.renderSessionPill();

    $$('[data-win]').forEach((b) => b.addEventListener('click', () => bp.win[b.dataset.win]()));
    $('#profile-mini').addEventListener('click', () => this.go('settings'));
    bp.on('tracker:event', (ev) => {
      if (ev.state) this.state = ev.state;
      this.renderSessionPill();
      if (ev.type === 'admins') toast(t('app.admin_detected'), 'warn');
      Views[this.current]?.onTracker?.(ev);
    });
    // Installation / mise à jour de Roblox et téléchargement des shaders (Cœur, CONTRACTS §2.2 et §2.4) :
    // tant que ces canaux ne sont pas livrés, le preload les ignore et rien ne s'affiche.
    bp.on('roblox:progress', (ev) => this.renderRobloxProgress(ev));
    bp.on('shaders:progress', (ev) => Views.shaders.onProgress(ev));
    setInterval(async () => {
      if (document.hidden) return;
      this.state = await bp.roblox.state();
      this.renderSessionPill();
    }, 15000);

    this.go('home');
  },

  async setStore(key, value) {
    this.store = await bp.store.set(key, value);
    return this.store;
  },

  // Textes fixes de index.html (info-bulles des boutons de la fenêtre) : data-i18n-title="clé".
  applyStaticTexts() {
    $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  },

  // Change la langue sans redémarrer : enregistre le réglage, recharge les textes puis redessine le décor et la vue.
  async setLanguage(code) {
    await this.setStore('language', code);
    await loadLocale(code);
    this.applyStaticTexts();
    this.renderNav();
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === this.current));
    this.renderProfile();
    this.renderSessionPill();
    this.go(this.current);
  },

  applyAccent(color) {
    document.documentElement.style.setProperty('--accent', color || '#7c5cff');
  },

  renderNav() {
    $('#nav').innerHTML = NAV.map((n) => n.section
      ? `<div class="nav-section">${t(n.section)}</div>`
      : `<button class="nav-item" data-view="${n.id}" aria-label="${esc(t(n.label))}" title="${esc(t(n.label))}">${icon(n.icon)}<span>${t(n.label)}</span><span class="count" data-count="${n.id}" hidden></span></button>`).join('');
    $$('.nav-item').forEach((b) => b.addEventListener('click', () => this.go(b.dataset.view)));
  },

  setCount(id, n) {
    const el = $(`[data-count="${id}"]`);
    if (!el) return;
    el.hidden = !n;
    el.textContent = n;
  },

  async renderProfile() {
    const p = this.store.profile;
    const el = $('#profile-mini');
    el.setAttribute('aria-label', p.userId ? (p.displayName || p.username) : t('app.add_username'));
    el.title = el.getAttribute('aria-label');
    if (!p.userId) {
      el.innerHTML = `<div class="ph"></div><div><div class="name">${t('app.guest')}</div><div class="sub">${t('app.add_username')}</div></div>`;
      return;
    }
    el.innerHTML = `<div class="ph"></div><div class="ellipsis"><div class="name ellipsis">${esc(p.displayName || p.username)}</div><div class="sub">@${esc(p.username)}</div></div>`;
    try {
      const th = await Rbx.userThumbs([p.userId]);
      if (th[p.userId]) el.querySelector('.ph').outerHTML = `<img src="${esc(th[p.userId])}" alt="">`;
    } catch { /* hors ligne */ }
  },

  // Le compteur de session avance localement entre deux événements : la minuterie ne tourne que pendant une partie.
  syncSessionTimer() {
    if (this.state.running && !this.sessionTimer) {
      this.sessionTimer = setInterval(() => { this.state.sessionSeconds++; this.renderSessionPill(); }, 1000);
    } else if (!this.state.running && this.sessionTimer) {
      clearInterval(this.sessionTimer);
      this.sessionTimer = null;
    }
  },

  // Bandeau « Roblox s'installe / se met à jour » (événement roblox:progress).
  async renderRobloxProgress(ev) {
    const el = $('#roblox-progress');
    if (ev.phase === 'done' || ev.phase === 'error') {
      el.hidden = true;
      if (ev.phase === 'error') return toast(ev.message || t('app.rbx_install_failed'), 'bad');
      this.info = await bp.info(); // Roblox vient d'être installé ou mis à jour
      return toast(ev.version ? t('app.rbx_ready_v', { version: ev.version }) : t('app.rbx_ready'), 'ok');
    }
    const label = { check: t('app.rbx_check'), download: t('app.rbx_download'), extract: t('app.rbx_extract') }[ev.phase] || t('app.rbx_working');
    const pct = ev.phase !== 'check' && ev.total ? Math.min(100, Math.round((ev.done / ev.total) * 100)) : 0;
    const detail = ev.phase === 'download' && ev.total ? `${fmtBytes(ev.done)} / ${fmtBytes(ev.total)}` : ev.phase === 'extract' && ev.total ? `${ev.done} / ${ev.total}` : '';
    el.hidden = false;
    el.innerHTML = `
      <div class="row"><b>${label}</b><span class="spacer"></span><span class="muted small">${detail} ${pct ? pct + ' %' : ''}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>`;
  },

  renderSessionPill() {
    this.syncSessionTimer();
    const el = $('#session-pill');
    const s = this.state;
    el.hidden = !s.running;
    if (!s.running) return;
    const where = s.current?.name ? `<b>${esc(s.current.name)}</b>` : `<b>${t('app.rbx_open')}</b>`;
    const inst = s.instances > 1 ? ` · ${t('app.windows', { n: s.instances })}` : '';
    el.innerHTML = `<span class="live"></span>${where}<span>${fmtClock(s.sessionSeconds)}${inst}${s.current?.region ? ' · ' + esc(s.current.region) : ''}</span>`;
  },

  async go(id) {
    if (!Views[id]) return;
    if (this.current && Views[this.current].leave) Views[this.current].leave();
    this.current = id;
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === id));
    const view = $('#view');
    view.scrollTop = 0;
    view.innerHTML = '<div class="fade-in" id="view-inner"></div>';
    try {
      await Views[id].render($('#view-inner'));
    } catch (e) {
      $('#view-inner').innerHTML = `<div class="notice bad">${icon('alert')}<div>${esc(t('common.error', { message: errMsg(e) }))}</div></div>`;
      window.__errors.push(`${id}: ${errMsg(e)}`);
    }
  },
};

App.init();
