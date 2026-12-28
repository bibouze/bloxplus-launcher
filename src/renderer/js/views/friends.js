// Amis : statut en ligne, jeu en cours, dernière fois vu en ligne (mémorisé par BloxPlus).
Views.friends = {
  timer: null,
  filter: 'all',

  async render(el) {
    const p = App.store.profile;
    if (!p.userId) {
      el.innerHTML = `
        <div class="view-head"><div><h1>${t('nav.friends')}</h1><p>${t('friends.intro_guest')}</p></div></div>
        <div class="card" style="max-width:560px">
          <div class="card-title"><h2>${icon('users')} ${t('friends.your_username')}</h2></div>
          <p class="hint">${t('friends.username_hint')}</p>
          <div class="row mt"><input class="input" id="uname" placeholder="${esc(t('friends.username_ph'))}" style="flex:1"><button class="btn primary" id="save">${t('friends.validate')}</button></div>
        </div>`;
      const save = (e) => busy(el.querySelector('#save'), async () => {
        const u = await Rbx.userByName(el.querySelector('#uname').value.trim());
        if (!u) throw new Error(t('friends.not_found'));
        await App.setStore('profile', { userId: u.id, username: u.name, displayName: u.displayName });
        App.renderProfile();
        toast(t('friends.welcome', { name: u.displayName }), 'ok');
        App.go('friends');
      });
      el.querySelector('#save').addEventListener('click', save);
      el.querySelector('#uname').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
      return;
    }

    el.innerHTML = `
      <div class="view-head">
        <div><h1>${t('nav.friends')}</h1><p>${t('friends.intro')}</p></div>
        <div class="actions"><button class="btn" id="refresh">${icon('refresh')} ${t('friends.refresh')}</button></div>
      </div>
      <div class="row">
        <div class="search">${icon('search')}<input class="input" id="fq" placeholder="${esc(t('friends.filter_ph'))}"></div>
        <button type="button" class="chip ${this.filter === 'all' ? 'on' : ''}" data-f="all">${t('friends.f_all')}</button>
        <button type="button" class="chip ${this.filter === 'online' ? 'on' : ''}" data-f="online">${t('presence.online')}</button>
        <button type="button" class="chip ${this.filter === 'ingame' ? 'on' : ''}" data-f="ingame">${t('presence.ingame')}</button>
      </div>
      <div class="notice mt">${icon('info')}<div>${t('friends.notice')}</div></div>
      <div id="list" class="mt"><div class="people">${'<div class="skeleton" style="height:76px"></div>'.repeat(9)}</div></div>`;

    el.querySelector('#refresh').addEventListener('click', (e) => busy(e.currentTarget, () => this.load(el)));
    el.querySelector('#fq').addEventListener('input', () => this.draw(el));
    el.querySelectorAll('[data-f]').forEach((c) => c.addEventListener('click', () => {
      this.filter = c.dataset.f;
      el.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === c));
      this.draw(el);
    }));
    await this.load(el).catch((e) => { const l = el.querySelector('#list'); if (l) l.innerHTML = `<div class="notice bad">${icon('alert')}<div>${esc(t('common.error', { message: errMsg(e) }))}</div></div>`; });
    // Vue quittée pendant le chargement (el détaché) : pas de minuterie orpheline.
    if (App.current !== 'friends' || !el.isConnected) return;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.load(el).catch(() => {}), 60000);
  },

  leave() { clearInterval(this.timer); },

  async load(el) {
    const uid = App.store.profile.userId;
    const fr = await Rbx.get(`https://friends.roblox.com/v1/users/${uid}/friends`, 120e3);
    const ids = (fr.data || []).map((f) => f.id);
    if (!ids.length) {
      el.querySelector('#list').innerHTML = emptyHtml('friends', t('home.no_friends'));
      return;
    }
    const [users, pres, thumbs] = await Promise.all([Rbx.users(ids), Rbx.presence(ids), Rbx.userThumbs(ids)]);
    App.store = await bp.store.get();
    const pById = Object.fromEntries(pres.map((p) => [p.userId, p]));
    this.people = users.map((u) => ({ ...u, presence: pById[u.id], thumb: thumbs[u.id], seen: App.store.friendSeen[u.id] }));
    this.people.sort((a, b) => (b.presence?.userPresenceType || 0) - (a.presence?.userPresenceType || 0) || (b.seen || 0) - (a.seen || 0) || a.displayName.localeCompare(b.displayName));
    App.setCount('friends', this.people.filter((p) => p.presence?.userPresenceType > 0).length);
    this.draw(el);
  },

  draw(el) {
    if (!this.people) return;
    const q = el.querySelector('#fq').value.trim().toLowerCase();
    const list = this.people.filter((p) => {
      const t = p.presence?.userPresenceType || 0;
      if (this.filter === 'online' && !t) return false;
      if (this.filter === 'ingame' && t !== 2) return false;
      return !q || p.name.toLowerCase().includes(q) || p.displayName.toLowerCase().includes(q);
    });
    const box = el.querySelector('#list');
    if (!list.length) { box.innerHTML = emptyHtml('friends', t('friends.no_match')); return; }
    box.innerHTML = `<div class="people">${list.map((p) => this.personHtml(p)).join('')}</div>`;
    box.querySelectorAll('[data-join]').forEach((b) => b.addEventListener('click', () => busy(b, () => launchPlace(b.dataset.place, b.dataset.join))));
    box.querySelectorAll('[data-profile]').forEach((b) => b.addEventListener('click', () => bp.open(`https://www.roblox.com/users/${b.dataset.profile}/profile`)));
  },

  personHtml(p) {
    const pr = p.presence;
    const ty = pr?.userPresenceType || 0;
    const canJoin = ty === 2 && pr.placeId && pr.gameId;
    const seen = ty > 0 ? '' : `<div class="loc muted small">${t('friends.last_seen', { when: p.seen ? timeAgo(p.seen) : t('friends.not_seen') })}</div>`;
    return `
      <div class="person">
        <div class="av">${p.thumb ? `<img src="${esc(p.thumb)}" alt="">` : '<div class="ph"></div>'}<span class="status-dot ${(PRESENCE[ty] || PRESENCE[0]).cls}"></span></div>
        <div class="who">
          <b class="ellipsis">${esc(p.displayName)}${p.hasVerifiedBadge ? VERIFIED : ''}</b>
          <div class="u ellipsis">@${esc(p.name)}</div>
          <div class="loc ellipsis">${presenceLine(pr)}</div>
          ${seen}
        </div>
        <div class="acts">
          ${canJoin ? `<button class="btn sm primary" data-join="${esc(pr.gameId)}" data-place="${esc(pr.placeId)}">${t('common.join')}</button>` : ''}
          <button class="btn sm ghost" data-profile="${esc(p.id)}" title="${esc(t('friends.profile'))}" aria-label="${esc(t('friends.profile'))}">${icon('external')}</button>
        </div>
      </div>`;
  },
};
