// Éditeur de FastFlags (réglages lisibles + table libre, import/export JSON). Monté dans Optimisation › Réglages avancés.
// Nom de FastFlag accepté, à la saisie comme à l'import : commence par une lettre (exclut aussi « __proto__ »).
const FLAG_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

const FFlagsEditor = {
  async mount(el) {
    const ff = await bp.fflags.get();
    this.flags = { ...ff.flags };
    this.allow = new Set(ff.allowlist);
    this.presetFlags = ff.presetFlags;

    el.innerHTML = `
      <div class="row wrap" style="justify-content:flex-end">
        <button class="btn sm" id="ff-import">${icon('plus')} ${t('ff.import')}</button>
        <button class="btn sm" id="ff-export">${icon('copy')} ${t('ff.copy')}</button>
        <button class="btn sm primary" id="ff-save">${t('set.save')}</button>
      </div>
      <div class="notice warn mt">${icon('alert')}<div>${t('ff.notice', { allowed: `<span class="badge ok">${t('ff.allowed')}</span>` })}</div></div>
      <div class="grid grid-2 mt" id="ff-friendly"></div>
      <div class="section-title">${t('ff.all')}</div>
      <table class="table" id="ff-table"></table>
      <div class="row mt">
        <input class="input mono" id="ff-key" placeholder="${esc(t('ff.name_ph'))}" style="flex:2">
        <input class="input mono" id="ff-val" placeholder="${esc(t('ff.value_ph'))}" style="flex:1">
        <button class="btn" id="ff-add">${icon('plus')} ${t('ff.add')}</button>
      </div>`;

    el.querySelector('#ff-save').addEventListener('click', (e) => busy(e.currentTarget, () => this.save()));
    el.querySelector('#ff-export').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      await navigator.clipboard.writeText(JSON.stringify(this.flags, null, 2));
      toast(t('ff.copied'), 'ok');
    }));
    el.querySelector('#ff-import').addEventListener('click', () => this.importDialog(el));
    el.querySelector('#ff-add').addEventListener('click', () => {
      const k = el.querySelector('#ff-key').value.trim();
      const v = el.querySelector('#ff-val').value.trim();
      if (!FLAG_NAME.test(k)) return toast(t('ff.bad_name'), 'warn');
      this.flags[k] = v;
      el.querySelector('#ff-key').value = '';
      el.querySelector('#ff-val').value = '';
      this.drawFlags(el);
    });

    this.drawFlags(el);
  },

  drawFlags(el) {
    // Réglages lisibles
    const f = this.flags;
    // Libellés fournis par le processus principal (en français) : remplacés par la clé « ff.<flag> » quand elle existe.
    const OPT = { Auto: 'ff.auto', 'Désactivé': 'opt.off', 'Très basse': 'opt.tex_vlow', Basse: 'opt.tex_low', Moyenne: 'opt.tex_mid', Haute: 'opt.tex_high' };
    const optLabel = (l) => (OPT[l] ? t(OPT[l]) : l);
    el.querySelector('#ff-friendly').innerHTML = this.presetFlags.map((p0) => {
      const p = { ...p0, label: tOr(`ff.${p0.key}`, p0.label) };
      if (p.type === 'renderer') {
        const val = f.FFlagDebugGraphicsPreferVulkan === 'True' ? 'vulkan' : f.FFlagDebugGraphicsPreferOpenGL === 'True' ? 'opengl' : f.FFlagDebugGraphicsPreferD3D11 === 'True' ? 'd3d11' : '';
        return this.row(p.label, `<select class="select" data-renderer>
          ${[['', t('opt.auto_value')], ['d3d11', 'DirectX 11'], ['vulkan', 'Vulkan'], ['opengl', 'OpenGL']].map(([v, l]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${l}</option>`).join('')}
        </select>`);
      }
      if (p.type === 'select') {
        return this.row(p.label, `<select class="select" data-flag="${p.key}">${p.options.map(([v, l]) => `<option value="${v}" ${String(f[p.key] ?? '') === v ? 'selected' : ''}>${optLabel(l)}</option>`).join('')}</select>`);
      }
      if (p.type === 'bool') {
        const on = p.invert ? f[p.key] === 'False' : f[p.key] === 'True';
        return this.row(p.label, `<label class="toggle"><input type="checkbox" data-bool="${p.key}" data-invert="${p.invert ? 1 : 0}" ${on ? 'checked' : ''}><span></span></label>`);
      }
      return this.row(p.label, `<input class="input" type="number" min="${p.min}" max="${p.max}" data-flag="${p.key}" value="${esc(f[p.key] ?? '')}" placeholder="${esc(t('ff.auto'))}" style="width:110px">`);
    }).join('');

    const friendly = el.querySelector('#ff-friendly');
    friendly.querySelectorAll('[data-flag]').forEach((i) => i.addEventListener('change', () => {
      const k = i.dataset.flag;
      if (i.value === '') delete f[k]; else f[k] = i.value;
      if (k === 'DFIntTextureQualityOverride') { if (i.value === '') delete f.DFFlagTextureQualityOverrideEnabled; else f.DFFlagTextureQualityOverrideEnabled = 'True'; }
      this.drawTable(el);
    }));
    friendly.querySelectorAll('[data-bool]').forEach((i) => i.addEventListener('change', () => {
      const k = i.dataset.bool;
      const invert = i.dataset.invert === '1';
      if (i.checked) f[k] = invert ? 'False' : 'True'; else delete f[k];
      this.drawTable(el);
    }));
    friendly.querySelector('[data-renderer]').addEventListener('change', (e) => {
      delete f.FFlagDebugGraphicsPreferVulkan; delete f.FFlagDebugGraphicsPreferOpenGL; delete f.FFlagDebugGraphicsPreferD3D11;
      const map = { d3d11: 'FFlagDebugGraphicsPreferD3D11', vulkan: 'FFlagDebugGraphicsPreferVulkan', opengl: 'FFlagDebugGraphicsPreferOpenGL' };
      if (map[e.target.value]) f[map[e.target.value]] = 'True';
      this.drawTable(el);
    });
    this.drawTable(el);
  },

  row(label, control) {
    return `<div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span>${label}</span>${control}</div>`;
  },

  drawTable(el) {
    const entries = Object.entries(this.flags).sort(([a], [b]) => a.localeCompare(b));
    const table = el.querySelector('#ff-table');
    if (!entries.length) { table.innerHTML = `<tr><td>${emptyHtml('flag', t('ff.none'))}</td></tr>`; return; }
    table.innerHTML = `<thead><tr><th>${t('ff.flag')}</th><th style="width:200px">${t('ff.value')}</th><th style="width:110px">${t('ff.status')}</th><th style="width:50px"></th></tr></thead><tbody>
      ${entries.map(([k, v]) => `<tr class="flag-row">
        <td>${esc(k)}</td>
        <td><input class="input mono" data-edit="${esc(k)}" value="${esc(v)}"></td>
        <td>${this.allow.has(k) ? `<span class="badge ok">${t('ff.allowed')}</span>` : `<span class="badge warn">${t('ff.may_ignore')}</span>`}</td>
        <td><button class="btn icon ghost" data-del="${esc(k)}" title="${esc(t('ff.delete'))}" aria-label="${esc(t('ff.delete'))}">${icon('trash')}</button></td>
      </tr>`).join('')}</tbody>`;
    table.querySelectorAll('[data-edit]').forEach((i) => i.addEventListener('change', () => { this.flags[i.dataset.edit] = i.value; }));
    table.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { delete this.flags[b.dataset.del]; this.drawFlags(el); }));
  },

  async save() {
    const r = await bp.fflags.set(this.flags);
    App.store = await bp.store.get();
    toast(r.written ? t('ff.saved_applied') : t('ff.saved_later'), 'ok');
  },

  importDialog(el) {
    const m = modal(`
      <div style="padding:24px">
        <h2 style="margin:0 0 6px">${t('ff.import_title')}</h2>
        <p class="hint">${t('ff.import_hint')}</p>
        <textarea class="input mt" id="ff-json" placeholder='{ "FIntDebugForceMSAASamples": "4" }'></textarea>
        <div class="row mt"><span class="spacer"></span><button class="btn ghost" data-close>${t('common.cancel')}</button><button class="btn primary" id="ff-do">${t('ff.import_btn')}</button></div>
      </div>`);
    m.el.querySelector('#ff-do').addEventListener('click', () => {
      try {
        const obj = JSON.parse(m.el.querySelector('#ff-json').value);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error();
        // Même règle que la saisie : nom valide et valeur simple (texte, nombre, booléen) ; le reste est ignoré.
        let n = 0;
        let skipped = 0;
        for (const [k, v] of Object.entries(obj)) {
          if (FLAG_NAME.test(k) && ['string', 'number', 'boolean'].includes(typeof v)) { this.flags[k] = String(v); n++; } else skipped++;
        }
        m.close();
        this.drawFlags(el);
        toast(t('ff.imported', { n }), 'ok');
        if (skipped) toast(t('ff.import_skipped', { n: skipped }), 'warn');
      } catch {
        toast(t('ff.bad_json'), 'bad');
      }
    });
  },
};
