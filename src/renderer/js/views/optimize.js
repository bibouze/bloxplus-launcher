// Optimisation : analyse du PC, optimisation automatique, 4 niveaux beauté / fluidité, réglages Windows.
const PRESET_ORDER = ['performance', 'balanced', 'quality', 'ultra'];
const FPS_LIMITS = ['auto', 60, 120, 144, 240, 'none'];
const PRESET_ICONS = { performance: 'zap', balanced: 'gauge', quality: 'eye', ultra: 'sparkles' };

Views.optimize = {
  async render(el) {
    const [presets, tweaks, game] = await Promise.all([bp.optimizer.presets(), bp.optimizer.tweaks().catch(() => ({})), bp.optimizer.gameSettings()]);
    this.presets = presets;
    const limit = App.store.launch.fpsLimit ?? 'auto';
    const fpsName = (v) => (v === 'auto' ? t('opt.auto_value') : v === 'none' ? t('opt.fps_none') : `${v} FPS`);
    const hw = App.store.hardware;

    el.innerHTML = `
      <div class="view-head">
        <div>
          <h1>${t('nav.optimize')}</h1>
          <p>${t('opt.intro')}</p>
        </div>
        <div class="actions"><button class="btn primary lg" id="auto">${icon('wand')} ${t('opt.auto')}</button></div>
      </div>

      <div class="card">
        <div class="card-title"><h2>${icon('cpu')} ${t('opt.my_pc')}</h2><button class="btn sm" id="scan">${icon('refresh')} ${hw ? t('opt.rescan') : t('opt.scan')}</button></div>
        <div id="hw"></div>
      </div>

      <div class="section-title">${t('opt.levels')}</div>
      <div class="grid grid-4" id="presets"></div>

      <div class="card mt">
        <div class="setting">
          <div class="label"><b>${t('opt.fps_cap')}</b><span id="fps-hint">${t(limit === 'none' ? 'opt.fps_none_hint' : 'opt.fps_hint')}</span></div>
          <select class="select" id="fps" aria-label="${esc(t('opt.fps_cap'))}">${FPS_LIMITS.map((v) => `<option value="${v}" ${v === limit ? 'selected' : ''}>${fpsName(v)}</option>`).join('')}</select>
        </div>
      </div>

      <div class="card mt">
        <div class="card-title"><h2>${icon('layers')} ${t('opt.compare')}</h2><p>${t('opt.compare_sub')}</p></div>
        <div id="compare"></div>
      </div>

      <div class="grid grid-2 mt">
        <div class="card">
          <div class="card-title"><h2>${icon('monitor')} ${t('opt.windows')}</h2></div>
          <div class="setting"><div class="label"><b>${t('opt.gpu')}</b><span>${t('opt.gpu_hint')}</span></div>${toggleHtml('tw-gpu', tweaks.gpu, t('opt.gpu'))}</div>
          <div class="setting"><div class="label"><b>${t('opt.fso')}</b><span>${t('opt.fso_hint')}</span></div>${toggleHtml('tw-fso', tweaks.fso, t('opt.fso'))}</div>
        </div>
        <div class="card">
          <div class="card-title"><h2>${icon('broom')} ${t('opt.clean_title')}</h2></div>
          <p class="hint">${t('opt.clean_hint')}</p>
          <button class="btn mt" id="clean">${icon('broom')} ${t('opt.clean')}</button>
          <div class="section-title" style="margin-top:20px">${t('opt.current')}</div>
          ${game ? `<dl class="hw-list">
            <dt>${t('opt.quality')}</dt><dd>${game.SavedQualityLevel ? `${game.SavedQualityLevel} / 10` : t('opt.auto_value')}</dd>
            <dt>${t('opt.render_level')}</dt><dd>${game.GraphicsQualityLevel ?? '?'} / 21</dd>
            <dt>${t('opt.fps_cap')}</dt><dd id="fps-now">${game.FramerateCap > 0 ? fpsName(game.FramerateCap > 1000 ? 'none' : game.FramerateCap) : t('opt.default')}</dd>
            <dt>${t('opt.fullscreen')}</dt><dd>${game.Fullscreen ? t('common.yes') : t('common.no')}</dd>
          </dl>` : `<span class="muted small">${t('opt.no_settings')}</span>`}
        </div>
      </div>

      <details class="card mt advanced" id="adv">
        <summary><h2>${icon('flag')} ${t('opt.advanced')} <span class="muted small">FastFlags</span></h2></summary>
        <p class="hint">${t('opt.advanced_hint')}</p>
        <div id="adv-body" class="mt"></div>
      </details>`;

    this.drawHardware(el, hw);
    this.drawPresets(el, hw);
    this.drawCompare(el);

    el.querySelector('#scan').addEventListener('click', (e) => busy(e.currentTarget, () => this.scan(el)));
    el.querySelector('#auto').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const h = App.store.hardware || await this.scan(el);
      await this.apply(el, h.recommended);
    }));
    el.querySelector('#fps').addEventListener('change', (e) => busy(null, async () => {
      const v = FPS_LIMITS.find((x) => String(x) === e.target.value);
      const r = await bp.optimizer.setFpsLimit(v);
      App.store = await bp.store.get();
      el.querySelector('#fps-hint').textContent = t(v === 'none' ? 'opt.fps_none_hint' : 'opt.fps_hint');
      const cap = (await bp.optimizer.gameSettings())?.FramerateCap;
      const now = el.querySelector('#fps-now');
      if (now && cap > 0) now.textContent = fpsName(cap > 1000 ? 'none' : cap);
      toast(t(r.running ? 'opt.fps_later' : 'opt.fps_saved'), r.running ? 'warn' : 'ok');
    }));
    el.querySelector('#tw-gpu').addEventListener('change', (e) => busy(null, async () => { await bp.optimizer.setTweak('gpu', e.target.checked); toast(t('opt.gpu_updated'), 'ok'); }));
    el.querySelector('#tw-fso').addEventListener('change', (e) => busy(null, async () => { await bp.optimizer.setTweak('fso', e.target.checked); toast(t('opt.fso_updated'), 'ok'); }));
    // L'éditeur de FastFlags n'est construit qu'à la première ouverture de la section.
    el.querySelector('#adv').addEventListener('toggle', (e) => {
      if (!e.target.open || e.target.dataset.ready) return;
      e.target.dataset.ready = '1';
      FFlagsEditor.mount(el.querySelector('#adv-body')).catch((err) => {
        e.target.dataset.ready = '';
        el.querySelector('#adv-body').innerHTML = `<div class="notice bad">${icon('alert')}<div>${esc(t('common.error', { message: err.message }))}</div></div>`;
      });
    });
    el.querySelector('#clean').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const freed = await bp.optimizer.clean();
      toast(t('opt.cleaned', { size: fmtBytes(freed) }), 'ok');
    }));

    if (!hw) this.scan(el).catch(() => {});
  },

  async scan(el) {
    el.querySelector('#hw').innerHTML = '<div class="skeleton" style="height:150px"></div>';
    const hw = await bp.optimizer.detect();
    App.store = await bp.store.get();
    if (App.current === 'optimize') {
      this.drawHardware(el, hw);
      this.drawPresets(el, hw);
    }
    return hw;
  },

  drawHardware(el, hw) {
    const box = el.querySelector('#hw');
    if (!hw) { box.innerHTML = '<div class="skeleton" style="height:150px"></div>'; return; }
    const labels = { performance: t('opt.cat_performance'), balanced: t('opt.cat_balanced'), quality: t('opt.cat_quality'), ultra: t('opt.cat_ultra') };
    const circ = 2 * Math.PI * 62;
    box.innerHTML = `
      <div class="row" style="gap:32px;align-items:center">
        <div class="gauge">
          <svg viewBox="0 0 150 150">
            <defs><linearGradient id="gaugeGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent-2)"/></linearGradient></defs>
            <circle class="track" cx="75" cy="75" r="62"/>
            <circle class="val" cx="75" cy="75" r="62" stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - hw.score / 100)}"/>
          </svg>
          <div class="center"><div><b>${hw.score}</b><span>${t('opt.score')}</span></div></div>
        </div>
        <dl class="hw-list" style="flex:1">
          <dt>${icon('cpu')} ${t('opt.cpu')}</dt><dd>${esc(hw.cpu)} <span class="muted">· ${t('opt.cores', { cores: hw.cores, threads: hw.threads })}</span></dd>
          <dt>${icon('monitor')} ${t('opt.gpu_name')}</dt><dd>${esc(hw.gpu.name)} ${hw.gpu.vram ? `<span class="muted">· ${fmtBytes(hw.gpu.vram)}</span>` : ''}</dd>
          <dt>${icon('memory')} ${t('opt.memory')}</dt><dd>${fmtBytes(hw.ram)}</dd>
          <dt>${icon('window')} ${t('opt.screen')}</dt><dd>${hw.gpu.width ? `${hw.gpu.width}×${hw.gpu.height} · ` : ''}${hw.gpu.refresh || '?'} Hz</dd>
        </dl>
        <div style="text-align:center;min-width:190px">
          <div class="muted small">${t('opt.category')}</div>
          <div style="font:650 20px var(--font-display);margin:4px 0 10px">${labels[hw.recommended]}</div>
          <span class="badge accent">${t('opt.recommended_is', { name: esc(t(`preset.${hw.recommended}`)) })}</span>
        </div>
      </div>`;
  },

  drawPresets(el, hw) {
    const current = App.store.preset;
    const dots = (n, cls) => `<span class="dots ${cls}">${[1, 2, 3, 4].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`;
    el.querySelector('#presets').innerHTML = PRESET_ORDER.map((id) => {
      const p = this.presets[id];
      return `
        <div class="card preset-card ${current === id ? 'current' : ''}">
          <div class="tags">
            ${hw?.recommended === id ? `<span class="badge accent">${t('opt.recommended')}</span>` : ''}
            ${current === id ? `<span class="badge ok">${t('opt.active')}</span>` : ''}
          </div>
          <div class="icon-wrap">${icon(PRESET_ICONS[id])}</div>
          <h3>${esc(t(`preset.${id}`))}</h3>
          <p>${esc(t(`preset.${id}_desc`))}</p>
          <div class="meter"><span>${t('opt.beauty')}</span>${dots(p.beauty, 'beauty')}<span>${t('opt.fluidity')}</span>${dots(p.fluidity, 'fluid')}</div>
          <button class="btn ${current === id ? 'ok' : ''}" data-apply="${id}">${current === id ? t('opt.applied') : t('opt.apply')}</button>
        </div>`;
    }).join('');
    el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => busy(b, () => this.apply(el, b.dataset.apply))));
  },

  drawCompare(el) {
    const msaa = (v) => (v === '0' ? t('opt.off') : `${v}x`);
    const tex = (v) => [t('opt.tex_vlow'), t('opt.tex_low'), t('opt.tex_mid'), t('opt.tex_high')][Number(v)] || t('ff.auto');
    const rows = [
      [t('opt.quality'), (p) => `${p.settings.SavedQualityLevel} / 10`],
      [t('opt.render_level'), (p) => `${p.flags.DFIntDebugFRMQualityLevelOverride} / 21`],
      [t('opt.aa'), (p) => msaa(p.flags.FIntDebugForceMSAASamples)],
      [t('opt.textures'), (p) => tex(p.flags.DFIntTextureQualityOverride)],
      [t('opt.grass'), (p) => (p.flags.FIntFRMMaxGrassDistance === '0' ? t('opt.no_grass') : t('opt.studs', { n: p.flags.FIntFRMMaxGrassDistance }))],
      [t('opt.mesh'), (p) => (p.flags.DFIntCSGLevelOfDetailSwitchingDistance === '0' ? t('opt.min') : p.flags.DFIntCSGLevelOfDetailSwitchingDistance ? t('opt.max') : t('opt.default'))],
      [t('opt.sky'), (p) => (p.flags.FFlagDebugSkyGray === 'True' ? t('opt.sky_gray') : t('opt.normal'))],
      [t('opt.fps_limit'), (p, id) => (id === 'performance' ? t('opt.fps_plus', { n: 240 }) : id === 'ultra' ? t('opt.fps_ultra') : t('opt.fps_screen'))],
    ];
    el.querySelector('#compare').innerHTML = `
      <table class="table">
        <thead><tr><th></th>${PRESET_ORDER.map((id) => `<th>${esc(t(`preset.${id}`))}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(([label, fn]) => `<tr><td class="muted">${label}</td>${PRESET_ORDER.map((id) => `<td>${fn(this.presets[id], id)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>`;
  },

  async apply(el, id) {
    const r = await bp.optimizer.apply(id);
    App.store = await bp.store.get();
    if (App.current === 'optimize') this.drawPresets(el, App.store.hardware);
    toast(t('opt.level_applied', { name: t(`preset.${id}`) }), 'ok');
    if (r.running) toast(t('opt.running_warn'), 'warn');
  },
};
