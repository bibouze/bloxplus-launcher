// Shaders : un interrupteur et un style. BloxPlus télécharge ReShade et les shaders tout seul (CONTRACTS §2.4).
const SHADER_PHASES = { download: 'sh.phase_download', extract: 'sh.phase_extract' };

Views.shaders = {
  prog: null, // dernier événement `shaders:progress` (la vue peut être fermée pendant le téléchargement)

  async render(el) {
    const [status, presets] = await Promise.all([bp.shaders.status(), bp.shaders.presets()]);
    // Ancien format de shaders:status (avant Cœur 1.3) : `imported`/`inRoblox` au lieu de `installed`.
    this.installed = status.installed ?? !!(status.imported || status.inRoblox);
    this.reshadeVersion = status.reshadeVersion || null;
    const enabled = status.enabled ?? App.store.shaders.enabled;
    const downloading = this.prog && ['download', 'extract'].includes(this.prog.phase);

    el.innerHTML = `
      <div class="view-head">
        <div>
          <h1>${t('nav.shaders')}</h1>
          <p>${t('sh.intro')}</p>
        </div>
        <div class="actions">
          <div class="card row" style="padding:10px 14px;gap:12px"><b>${t('nav.shaders')}</b>${toggleHtml('sh-on', enabled, t('nav.shaders'))}</div>
        </div>
      </div>

      <div class="card" id="sh-status"></div>

      <div class="section-title">${t('sh.styles')}</div>
      <div class="grid grid-3" id="presets"></div>

      <div class="notice warn mt">${icon('alert')}<div>${t('sh.warning')}</div></div>`;

    this.drawStatus(el, enabled);
    this.drawPresets(el, presets);

    el.querySelector('#sh-on').addEventListener('change', (e) => busy(null, async () => {
      const box = e.target;
      const r = await bp.shaders.set({ enabled: box.checked });
      App.store = await bp.store.get();
      if (r?.result === 'error') {
        box.checked = !box.checked;
        throw new Error(r.message || t('sh.toggle_failed'));
      }
      if (r?.result === 'downloading' || (box.checked && !this.installed)) {
        toast(t('sh.downloading'), 'ok');
      } else if (r?.result === 'pending' || r?.running) {
        toast(t('sh.next_launch'), 'warn');
      } else {
        toast(box.checked ? t('home.shaders_on') : t('home.shaders_off'), 'ok');
      }
      this.drawStatus(el, box.checked);
    }));
  },

  drawStatus(el, enabled) {
    const box = el.querySelector('#sh-status');
    if (!box) return;
    const p = this.prog;
    if (p && ['download', 'extract'].includes(p.phase)) {
      const pct = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
      box.innerHTML = `
        <div class="card-title"><h2>${icon('wand')} ${t(SHADER_PHASES[p.phase])}</h2><span class="badge warn">${pct} %</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <p class="hint mt">${p.phase === 'download' && p.total ? t('sh.of', { done: fmtBytes(p.done), total: fmtBytes(p.total) }) : t('sh.few_seconds')}. ${t('sh.can_leave')}</p>`;
      return;
    }
    const state = !this.installed
      ? `<span class="badge">${t('sh.on_first_use')}</span>`
      : `<span class="badge ok">${t('sh.ready')}${this.reshadeVersion ? ' · ' + esc(this.reshadeVersion) : ''}</span>`;
    box.innerHTML = `
      <div class="card-title"><h2>${icon('wand')} ${enabled ? t('home.shaders_on') : t('home.shaders_off')}</h2>${state}</div>
      <p class="hint">${p?.phase === 'error' ? esc(p.message || t('sh.failed')) : t('sh.nothing_to_do')}</p>`;
  },

  drawPresets(el, presets) {
    const current = App.store.shaders.preset;
    el.querySelector('#presets').innerHTML = presets.map((p) => `
      <div class="card shader-card ${p.id === current ? 'current' : ''}" data-preset="${esc(p.id)}">
        <div class="swatch" style="background: linear-gradient(120deg, ${p.colors.map(esc).join(', ') || '#333, #555'})">
          ${p.id === current ? `<span class="badge">${t('sh.selected')}</span>` : ''}
        </div>
        <div class="body">
          <h3>${esc(tOr(`sh.${p.id}`, p.name))}</h3>
          <p>${esc(tOr(`sh.${p.id}_desc`, p.desc))}</p>
          <div class="row small muted">${t('sh.cost')} <span class="dots fluid">${[1, 2, 3].map((i) => `<i class="${i <= p.cost ? 'on' : ''}" style="${i <= p.cost ? 'background:linear-gradient(90deg,#fbbf24,#f87171)' : ''}"></i>`).join('')}</span></div>
          <div class="row wrap" style="gap:5px">${p.techniques.map((tq) => `<span class="badge">${esc(tq)}</span>`).join('')}</div>
        </div>
      </div>`).join('');
    el.querySelectorAll('[data-preset]').forEach((c) => c.addEventListener('click', () => busy(null, async () => {
      const r = await bp.shaders.set({ preset: c.dataset.preset });
      App.store = await bp.store.get();
      this.drawPresets(el, presets);
      toast(r?.result === 'pending' || r?.running ? t('sh.style_pending') : t('sh.style_applied'), 'ok');
    })));
  },

  // Appelé par app.js à chaque `shaders:progress`, vue ouverte ou non.
  onProgress(ev) {
    this.prog = ev;
    if (ev.phase === 'done') {
      this.installed = true;
      toast(t('sh.ready_toast'), 'ok');
    } else if (ev.phase === 'error') {
      toast(ev.message || t('sh.download_failed'), 'bad');
    }
    if (App.current === 'shaders') {
      const el = $('#view-inner');
      if (!el) return;
      if (ev.phase === 'done' || ev.phase === 'error') {
        App.go('shaders'); // relit l'état réel (interrupteur remis à sa place en cas d'échec)
      } else {
        this.drawStatus(el, el.querySelector('#sh-on')?.checked);
      }
    }
  },
};
