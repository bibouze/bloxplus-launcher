// Jeux & serveurs : recherche, jeux populaires, favoris, navigateur de serveurs avec ping.
Views.games = {
  async render(el) {
    el.innerHTML = `
      <div class="view-head">
        <div>
          <h1>${t('nav.games')}</h1>
          <p>${t('games.intro')}</p>
        </div>
      </div>
      <div class="row">
        <div class="search">${icon('search')}<input class="input" id="q" placeholder="${esc(t('games.search_ph'))}"></div>
        <button class="btn primary" id="go">${t('games.search')}</button>
      </div>
      <div id="results"></div>
      <div id="favs"></div>
      <div id="sorts"></div>`;

    const q = el.querySelector('#q');
    const run = () => this.search(el, q.value.trim());
    el.querySelector('#go').addEventListener('click', run);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

    await Promise.all([this.renderFavorites(el), this.renderSorts(el)]);
  },

  bindCards(root) {
    root.querySelectorAll('.game-card').forEach((c) => c.addEventListener('click', () => this.openGame(Number(c.dataset.universe))));
  },

  async search(el, query) {
    const box = el.querySelector('#results');
    if (!query) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="section-title">${t('games.results')}</div><div class="games-grid">${'<div class="skeleton" style="height:230px"></div>'.repeat(6)}</div>`;
    try {
      const r = await Rbx.get(`https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(query)}&sessionId=${crypto.randomUUID()}&pageType=all`, 60e3);
      const games = (r.searchResults || []).filter((g) => g.contentGroupType === 'Game').flatMap((g) => g.contents).slice(0, 30);
      if (!games.length) { box.innerHTML = `<div class="section-title">${t('games.results')}</div>${emptyHtml('search', t('games.none'))}`; return; }
      const icons = await Rbx.gameIcons(games.map((g) => g.universeId));
      box.innerHTML = `<div class="section-title">${t('games.results_for', { query: esc(query) })}</div><div class="games-grid">${games.map((g) => gameCardHtml(g, icons[g.universeId])).join('')}</div>`;
      this.bindCards(box);
    } catch (e) {
      box.innerHTML = `<div class="notice bad mt">${icon('alert')}<div>${esc(errMsg(e))}</div></div>`;
    }
  },

  async renderFavorites(el) {
    const box = el.querySelector('#favs');
    try {
      // Favoris = [{ placeId, universeId? }] tenus par Cœur (§4.3) ; l'universeId manquant se retrouve depuis le placeId.
      const favs = await bp.favorites.list();
      const ids = (await Promise.all(favs.map((f) => f.universeId || Rbx.universeOf(f.placeId).catch(() => null)))).filter(Boolean);
      if (!ids.length) { box.innerHTML = ''; return; }
      const [games, icons] = await Promise.all([Rbx.games(ids), Rbx.gameIcons(ids)]);
      box.innerHTML = `<div class="section-title">${icon('star')} ${t('games.favorites')}</div><div class="games-grid">${games.map((g) => gameCardHtml({ ...g, universeId: g.id, playerCount: g.playing }, icons[g.id])).join('')}</div>`;
      this.bindCards(box);
    } catch { box.innerHTML = ''; }
  },

  async renderSorts(el) {
    const box = el.querySelector('#sorts');
    box.innerHTML = `<div class="section-title">${t('games.popular')}</div><div class="h-scroll">${'<div class="skeleton" style="height:230px"></div>'.repeat(6)}</div>`;
    try {
      const r = await Rbx.get(`https://apis.roblox.com/explore-api/v1/get-sorts?sessionId=${crypto.randomUUID()}&device=computer&country=all`, 300e3);
      const names = { 'top-playing-now': t('games.sort_top'), 'top-trending': t('games.sort_trending'), 'up-and-coming': t('games.sort_rising'), 'fun-with-friends': t('games.sort_friends'), 'top-revisited': t('games.sort_revisited') };
      const sorts = (r.sorts || []).filter((s) => s.contentType === 'Games' && s.games?.length).slice(0, 4);
      const icons = await Rbx.gameIcons(sorts.flatMap((s) => s.games.slice(0, 20).map((g) => g.universeId)));
      box.innerHTML = sorts.map((s) => `
        <div class="section-title">${esc(names[s.sortId] || s.sortDisplayName)}</div>
        <div class="h-scroll">${s.games.slice(0, 20).map((g) => gameCardHtml(g, icons[g.universeId])).join('')}</div>`).join('');
      this.bindCards(box);
    } catch (e) {
      box.innerHTML = `<div class="notice warn mt">${icon('alert')}<div>${esc(t('games.popular_error', { message: errMsg(e) }))}</div></div>`;
    }
  },

  // ---------- Fiche d'un jeu + serveurs ----------
  async openGame(universeId) {
    const m = modal(`<div class="banner"><button class="btn icon close" data-close aria-label="${esc(t('common.close'))}" title="${esc(t('common.close'))}">${icon('x')}</button></div><div class="content"><div class="skeleton" style="height:300px"></div></div>`);
    let game;
    try {
      [game] = await Rbx.games([universeId]);
    } catch (e) {
      m.el.querySelector('.content').innerHTML = `<div class="notice bad">${icon('alert')}<div>${esc(errMsg(e))}</div></div>`;
      return;
    }
    const content = m.el.querySelector('.content');
    // Jeu supprimé ou privé : l'API ne renvoie rien, ou une fiche « [TITLE UNAVAILABLE] » sans rootPlaceId (M5).
    if (!game?.rootPlaceId) { content.innerHTML = `<div class="notice warn">${icon('alert')}<div>${t('games.unavailable')}</div></div>`; return; }
    const banner = await Rbx.gameBanner(universeId).catch(() => null);
    if (banner) m.el.querySelector('.banner').style.backgroundImage = `url("${banner}")`;
    const placeId = game.rootPlaceId;
    let fav = (await bp.favorites.list().catch(() => [])).some((f) => String(f.placeId) === String(placeId));
    content.innerHTML = `
      <h2>${esc(game.name)}</h2>
      <div class="row wrap small muted" style="margin-bottom:10px">
        <span>${t('games.by')} <b style="color:var(--text)">${esc(game.creator?.name || '?')}</b>${game.creator?.hasVerifiedBadge ? VERIFIED : ''}</span>
        <span>· ${t('games.players', { n: fmtNum(game.playing) })}</span>
        <span>· ${t('games.visits', { n: fmtNum(game.visits) })}</span>
        <span>· ${t('games.max_per_server', { n: game.maxPlayers })}</span>
      </div>
      <div class="desc">${esc(game.description || '')}</div>
      <div class="row mt">
        <button class="btn primary" id="g-play">${icon('play')} ${t('home.play')}</button>
        <button class="btn ok" id="g-best">${icon('zap')} ${t('games.best')}</button>
        <button class="btn" id="g-small">${icon('users')} ${t('games.small')}</button>
        <button class="btn" id="g-fav">${icon('star')} <span>${fav ? t('games.unfav') : t('games.fav')}</span></button>
        <span class="spacer"></span>
        <button class="btn ghost sm" id="g-web">${icon('external')} ${t('games.page')}</button>
      </div>
      <div class="card mt">
        <div class="card-title">
          <h2>${icon('globe')} ${t('games.servers')}</h2>
          <div class="row">
            <button type="button" class="chip on" data-sort="ping">${t('games.sort_ping')}</button>
            <button type="button" class="chip" data-sort="full">${t('games.sort_full')}</button>
            <button type="button" class="chip" data-sort="empty">${t('games.sort_empty')}</button>
            <button class="btn ghost sm" id="g-refresh" aria-label="${esc(t('games.refresh'))}" title="${esc(t('games.refresh'))}">${icon('refresh')}</button>
          </div>
        </div>
        <p class="hint" style="margin:-6px 0 10px">${t('games.ping_hint')}</p>
        <div id="servers"></div>
        <div class="row mt"><button class="btn sm" id="g-more" hidden>${t('games.more')}</button></div>
      </div>`;

    let servers = [];
    let cursor = '';
    let sort = 'ping';

    const draw = () => {
      const list = [...servers].sort((a, b) =>
        sort === 'ping' ? (a.ping ?? 9999) - (b.ping ?? 9999)
          : sort === 'full' ? b.playing - a.playing : a.playing - b.playing);
      const box = content.querySelector('#servers');
      if (!list.length) { box.innerHTML = emptyHtml('globe', t('games.no_servers')); return; }
      box.innerHTML = `<table class="table"><thead><tr><th>${t('games.th_players')}</th><th>${t('games.th_ping')}</th><th>${t('games.th_fps')}</th><th>${t('games.th_id')}</th><th></th></tr></thead><tbody>
        ${list.map((s) => {
          const pc = s.ping == null ? '' : s.ping < 80 ? 'good' : s.ping < 160 ? 'mid' : 'bad';
          return `<tr>
            <td><div class="players-bar"><div class="bar"><i style="width:${(s.playing / s.maxPlayers) * 100}%"></i></div><span class="small">${s.playing}/${s.maxPlayers}</span></div></td>
            <td><span class="ping ${pc}">${s.ping ?? '?'} ms</span></td>
            <td class="muted">${s.fps ? Math.round(s.fps) : '?'}</td>
            <td class="mono muted">${esc(s.id.slice(0, 8))}</td>
            <td style="text-align:right"><button class="btn sm" data-join="${esc(s.id)}" ${s.playing >= s.maxPlayers ? 'disabled' : ''}>${t('common.join')}</button></td>
          </tr>`;
        }).join('')}</tbody></table>`;
      box.querySelectorAll('[data-join]').forEach((b) => b.addEventListener('click', () => busy(b, () => launchPlace(placeId, b.dataset.join))));
    };

    const load = async (reset) => {
      if (reset) { servers = []; cursor = ''; content.querySelector('#servers').innerHTML = '<div class="skeleton" style="height:180px"></div>'; }
      try {
        const r = await Rbx.get(`https://games.roblox.com/v1/games/${placeId}/servers/Public?limit=100&sortOrder=Desc&excludeFullGames=false${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 0);
        servers.push(...(r.data || []));
        cursor = r.nextPageCursor;
        content.querySelector('#g-more').hidden = !cursor;
        draw();
      } catch (e) {
        content.querySelector('#servers').innerHTML = `<div class="notice bad">${icon('alert')}<div>${esc(errMsg(e))}</div></div>`;
      }
    };

    content.querySelectorAll('[data-sort]').forEach((c) => c.addEventListener('click', () => {
      sort = c.dataset.sort;
      content.querySelectorAll('[data-sort]').forEach((x) => x.classList.toggle('on', x === c));
      draw();
    }));
    content.querySelector('#g-refresh').addEventListener('click', () => load(true));
    content.querySelector('#g-more').addEventListener('click', (e) => busy(e.currentTarget, () => load(false)));
    content.querySelector('#g-play').addEventListener('click', (e) => busy(e.currentTarget, () => launchPlace(placeId)));
    content.querySelector('#g-best').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const best = servers.filter((s) => s.playing < s.maxPlayers && s.ping != null).sort((a, b) => a.ping - b.ping)[0];
      if (!best) throw new Error(t('games.no_server_avail'));
      await launchPlace(placeId, best.id);
      toast(t('games.picked', { ping: best.ping, playing: best.playing, max: best.maxPlayers }));
    }));
    content.querySelector('#g-small').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const small = servers.filter((s) => s.playing < s.maxPlayers && s.playing > 0).sort((a, b) => a.playing - b.playing || (a.ping ?? 999) - (b.ping ?? 999))[0];
      if (!small) throw new Error(t('games.no_small'));
      await launchPlace(placeId, small.id);
    }));
    content.querySelector('#g-fav').addEventListener('click', (e) => {
      const b = e.currentTarget;
      // Le texte se met à jour après busy(), qui remet le contenu d'origine du bouton en fin d'action.
      busy(b, async () => { fav = await bp.favorites.toggle(placeId); }).then(() => {
        b.querySelector('span').textContent = fav ? t('games.unfav') : t('games.fav');
        if (App.current === 'games') this.renderFavorites($('#view-inner'));
      });
    });
    content.querySelector('#g-web').addEventListener('click', () => bp.open(`https://www.roblox.com/games/${placeId}`));

    load(true);
  },
};
