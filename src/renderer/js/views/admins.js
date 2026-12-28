// Admins : liste des membres du staff Roblox (ou des admins d'un groupe au choix),
// leur statut, et une alerte si l'un d'eux se trouve sur ton serveur.
const ROBLOX_GROUP = 1200769;

Views.admins = {
  timer: null,
  group: ROBLOX_GROUP,
  selectedRoles: null,
  people: null,

  async render(el) {
    el.innerHTML = `
      <div class="view-head">
        <div>
          <h1>${t('nav.admins')}</h1>
          <p>${t('admins.intro')}</p>
        </div>
        <div class="actions"><button class="btn" id="refresh">${icon('refresh')} ${t('friends.refresh')}</button></div>
      </div>

      <div class="grid grid-4">
        <div class="card stat"><span class="k">${icon('shield')} ${t('admins.tracked')}</span><span class="v" id="s-total">–</span></div>
        <div class="card stat"><span class="k"><span class="status-dot online"></span> ${t('presence.online')}</span><span class="v" id="s-online">–</span></div>
        <div class="card stat"><span class="k"><span class="status-dot ingame"></span> ${t('presence.ingame')}</span><span class="v" id="s-ingame">–</span></div>
        <div class="card stat"><span class="k">${icon('bell')} ${t('admins.alert')}</span>
          <div class="row" style="margin-top:4px">${toggleHtml('t-alert', App.store.notify.adminInServer, t('admins.alert_hint'))}<span class="small muted">${t('admins.alert_hint')}</span></div>
        </div>
      </div>

      <div id="in-server"></div>

      <div class="card mt">
        <div class="card-title">
          <h2>${icon('users')} ${t('admins.group')}</h2>
          <div class="row">
            <select class="select" id="g-preset">
              <option value="${ROBLOX_GROUP}">${t('admins.roblox_staff')}</option>
              <option value="custom">${t('admins.other_group')}</option>
            </select>
            <input class="input" id="g-id" placeholder="${esc(t('admins.group_id'))}" style="width:150px" hidden>
            <button class="btn sm" id="g-load" hidden>${t('admins.load')}</button>
          </div>
        </div>
        <div id="roles" class="row wrap"></div>
      </div>

      <div class="row mt">
        <div class="search">${icon('search')}<input class="input" id="aq" placeholder="${esc(t('admins.search_ph'))}"></div>
        <button type="button" class="chip on" data-f="all">${t('friends.f_all')}</button>
        <button type="button" class="chip" data-f="online">${t('presence.online')}</button>
      </div>
      <div id="list" class="mt"><div class="people">${'<div class="skeleton" style="height:76px"></div>'.repeat(12)}</div></div>
      <p class="hint mt">${t('admins.privacy_hint')}</p>`;

    this.filter = 'all';
    el.querySelector('#t-alert').addEventListener('change', async (e) => {
      await App.setStore('notify.adminInServer', e.target.checked);
      toast(e.target.checked ? t('admins.alert_on') : t('admins.alert_off'));
    });
    const preset = el.querySelector('#g-preset');
    if (this.group !== ROBLOX_GROUP) { preset.value = 'custom'; el.querySelector('#g-id').value = this.group; }
    const syncCustom = () => {
      const custom = preset.value === 'custom';
      el.querySelector('#g-id').hidden = !custom;
      el.querySelector('#g-load').hidden = !custom;
    };
    syncCustom();
    preset.addEventListener('change', () => {
      syncCustom();
      if (preset.value !== 'custom') { this.group = ROBLOX_GROUP; this.selectedRoles = null; this.loadGroup(el).catch((e) => this.fail(el, e)); }
    });
    el.querySelector('#g-load').addEventListener('click', (e) => {
      const id = Number(el.querySelector('#g-id').value.trim().match(/\d+/)?.[0]);
      if (!id) return toast(t('admins.bad_group'), 'warn');
      this.group = id;
      this.selectedRoles = null;
      busy(e.currentTarget, () => this.loadGroup(el));
    });
    el.querySelector('#refresh').addEventListener('click', (e) => busy(e.currentTarget, () => this.loadPresence(el)));
    el.querySelector('#aq').addEventListener('input', () => this.draw(el));
    el.querySelectorAll('[data-f]').forEach((c) => c.addEventListener('click', () => {
      this.filter = c.dataset.f;
      el.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === c));
      this.draw(el);
    }));

    await this.loadGroup(el).catch((e) => this.fail(el, e));
    // Vue quittée pendant le chargement (el détaché) : pas de minuterie orpheline.
    if (App.current !== 'admins' || !el.isConnected) return;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.loadPresence(el).catch(() => {}), 60000);
  },

  leave() { clearInterval(this.timer); },

  onTracker() {
    const el = $('#view-inner');
    if (el && this.people) this.drawInServer(el);
  },

  // Erreur de chargement : message dans la liste plutôt qu'une promesse rejetée sans suite.
  fail(el, e) {
    const box = el.querySelector('#list');
    if (box) box.innerHTML = `<div class="notice bad">${icon('alert')}<div>${esc(t('common.error', { message: errMsg(e) }))}</div></div>`;
  },

  // Jeton de requête : seule la dernière demande (groupe ou rôles) écrit dans la page.
  async loadGroup(el) {
    const req = this.req = (this.req || 0) + 1;
    const r = await Rbx.get(`https://groups.roblox.com/v1/groups/${this.group}/roles`, 600e3);
    if (req !== this.req || !el.isConnected) return;
    const roles = (r.roles || []).filter((x) => x.rank > 0 && !x.isBase && x.memberCount > 0).sort((a, b) => b.rank - a.rank);
    if (!this.selectedRoles) {
      // Par défaut : les rôles les plus hauts, jusqu'à ~300 personnes (pour Roblox : rang 100 et plus).
      let total = 0;
      this.selectedRoles = new Set();
      for (const role of roles) {
        if (this.group === ROBLOX_GROUP && role.rank < 100) break;
        if (total && total + role.memberCount > 300) break;
        this.selectedRoles.add(role.id);
        total += role.memberCount;
      }
    }
    const box = el.querySelector('#roles');
    box.innerHTML = roles.map((role) => `
      <button type="button" class="chip ${this.selectedRoles.has(role.id) ? 'on' : ''}" data-role="${esc(role.id)}">
        ${esc(role.name)} <span class="muted">· ${t('admins.rank', { rank: role.rank })} · ${role.memberCount}</span>
      </button>`).join('') || `<span class="muted">${t('admins.no_roles')}</span>`;
    box.querySelectorAll('[data-role]').forEach((c) => c.addEventListener('click', () => {
      const id = Number(c.dataset.role);
      const role = roles.find((x) => x.id === id);
      if (!this.selectedRoles.has(id) && role.memberCount > 1000) {
        toast(t('admins.big_role', { name: role.name, n: role.memberCount }), 'warn');
      }
      if (this.selectedRoles.has(id)) this.selectedRoles.delete(id); else this.selectedRoles.add(id);
      c.classList.toggle('on');
      this.loadMembers(el, roles).catch((e) => this.fail(el, e));
    }));
    await this.loadMembers(el, roles);
  },

  async loadMembers(el, roles) {
    const req = this.req = (this.req || 0) + 1;
    const stale = () => req !== this.req || !el.isConnected;
    el.querySelector('#list').innerHTML = `<div class="people">${'<div class="skeleton" style="height:76px"></div>'.repeat(9)}</div>`;
    const members = [];
    for (const role of roles.filter((x) => this.selectedRoles.has(x.id))) {
      let cursor = '';
      let pages = 0;
      do {
        const r = await Rbx.get(`https://groups.roblox.com/v1/groups/${this.group}/roles/${role.id}/users?limit=100&sortOrder=Desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 600e3);
        if (stale()) return;
        for (const u of r.data || []) members.push({ id: u.userId, name: u.username, displayName: u.displayName, hasVerifiedBadge: u.hasVerifiedBadge, role: role.name, rank: role.rank });
        cursor = r.nextPageCursor;
      } while (cursor && ++pages < 10);
    }
    this.people = members;
    // Liste transmise au processus principal pour l'alerte « admin sur mon serveur ».
    await App.setStore('adminWatch', { ids: members.slice(0, 500).map((m) => m.id) });
    if (stale()) return;
    el.querySelector('#s-total').textContent = members.length;
    await this.loadPresence(el);
  },

  async loadPresence(el) {
    if (!this.people?.length) { this.draw(el); return; }
    const ids = this.people.map((p) => p.id);
    const [pres, thumbs] = await Promise.all([Rbx.presence(ids), Rbx.userThumbs(ids)]);
    const byId = Object.fromEntries(pres.map((p) => [p.userId, p]));
    for (const p of this.people) { p.presence = byId[p.id]; p.thumb = thumbs[p.id]; }
    this.people.sort((a, b) => (b.presence?.userPresenceType || 0) - (a.presence?.userPresenceType || 0) || b.rank - a.rank || a.name.localeCompare(b.name));
    const online = this.people.filter((p) => p.presence?.userPresenceType > 0).length;
    el.querySelector('#s-online').textContent = online;
    el.querySelector('#s-ingame').textContent = this.people.filter((p) => p.presence?.userPresenceType === 2).length;
    App.setCount('admins', online);
    this.draw(el);
    this.drawInServer(el);
  },

  drawInServer(el) {
    const box = el.querySelector('#in-server');
    const cur = App.state.current;
    if (!box) return;
    if (!cur) { box.innerHTML = ''; return; }
    const here = (this.people || []).filter((p) => p.presence?.gameId && p.presence.gameId === cur.jobId);
    box.innerHTML = here.length
      ? `<div class="notice bad mt">${icon('alert')}<div><b>${t('admins.in_server', { n: here.length })}</b> ${here.map((p) => `${esc(p.displayName)} (@${esc(p.name)})`).join(', ')}</div></div>`
      : `<div class="notice mt">${icon('shield')}<div>${t('admins.none_in_server')}${cur.name ? ` (${esc(cur.name)})` : ''}.</div></div>`;
  },

  draw(el) {
    const box = el.querySelector('#list');
    if (!this.people) return;
    const q = el.querySelector('#aq').value.trim().toLowerCase();
    const list = this.people.filter((p) => (this.filter !== 'online' || p.presence?.userPresenceType > 0) && (!q || p.name.toLowerCase().includes(q) || p.displayName.toLowerCase().includes(q) || p.role.toLowerCase().includes(q)));
    if (!list.length) { box.innerHTML = emptyHtml('shield', t('admins.no_match')); return; }
    box.innerHTML = `<div class="people">${list.map((p) => {
      const pr = p.presence;
      const ty = pr?.userPresenceType || 0;
      const canJoin = ty === 2 && pr.placeId && pr.gameId;
      return `
        <div class="person">
          <div class="av">${p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy">` : '<div class="ph"></div>'}<span class="status-dot ${(PRESENCE[ty] || PRESENCE[0]).cls}"></span></div>
          <div class="who">
            <b class="ellipsis">${esc(p.displayName)}${p.hasVerifiedBadge ? VERIFIED : ''}</b>
            <div class="u ellipsis">@${esc(p.name)}</div>
            <div class="loc row" style="gap:6px"><span class="badge accent">${esc(p.role)}</span>${ty ? presenceLine(pr) : ''}</div>
          </div>
          <div class="acts">
            ${canJoin ? `<button class="btn sm primary" data-join="${esc(pr.gameId)}" data-place="${esc(pr.placeId)}">${t('common.join')}</button>` : ''}
            <button class="btn sm ghost" data-profile="${esc(p.id)}" title="${esc(t('friends.profile'))}" aria-label="${esc(t('friends.profile'))}">${icon('external')}</button>
          </div>
        </div>`;
    }).join('')}</div>`;
    box.querySelectorAll('[data-join]').forEach((b) => b.addEventListener('click', () => busy(b, () => launchPlace(b.dataset.place, b.dataset.join))));
    box.querySelectorAll('[data-profile]').forEach((b) => b.addEventListener('click', () => bp.open(`https://www.roblox.com/users/${b.dataset.profile}/profile`)));
  },
};
