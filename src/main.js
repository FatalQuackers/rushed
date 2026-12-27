// RUSHED site behaviour: theme toggle, mobile menu, contact form, scroll progress.
(() => {
  const root = document.documentElement;
  const qs = (sel, el = document) => el.querySelector(sel);
  const qsa = (sel, el = document) => Array.from(el.querySelectorAll(sel));

  root.classList.add('js');

  const yearEl = qs('#year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const themeBtn = qs('.theme-btn');
  const paintThemeBtn = () => {
    const light = root.getAttribute('data-theme') === 'light';
    themeBtn.setAttribute('aria-pressed', String(!light));
    themeBtn.setAttribute('aria-label', light ? 'Switch to Midnight Blue mode' : 'Switch to light mode');
  };
  if (themeBtn) {
    paintThemeBtn();
    themeBtn.addEventListener('click', () => {
      const toLight = root.getAttribute('data-theme') !== 'light';
      if (toLight) root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
      try { localStorage.setItem('rushed-theme-v2', toLight ? 'light' : 'dark'); } catch (e) {}
      paintThemeBtn();
    });
  }

  const form = qs('#talk-form');
  if (form) {
    const note = qs('.form-note', form);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const missing = qsa('[required]', form).filter(f => !f.value.trim());
      qsa('[required]', form).forEach(f => f.classList.toggle('is-invalid', !f.value.trim()));
      if (missing.length) {
        note.textContent = 'Add your name and a message first.';
        note.classList.add('is-error');
        missing[0].focus();
        return;
      }
      const data = new FormData(form);
      const body = [
        `Name: ${data.get('name')}`,
        data.get('roblox') ? `Roblox: ${data.get('roblox')}` : '',
        `Topic: ${data.get('topic')}`,
        '',
        data.get('message')
      ].filter((line, i) => line !== '' || i === 3).join('\n');
      const subject = `${data.get('topic')} — RUSHED`;
      note.classList.remove('is-error');
      note.textContent = 'Opening your email app… press send there to reach us.';
      window.location.href = `mailto:hello@rushed.studio?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    });
  }

  const track = qs('.progress');
  const bar = qs('.progress span');
  if (track && bar) {
    let hideTimer = 0;
    const paintProgress = () => {
      const room = root.scrollHeight - window.innerHeight;
      bar.style.width = (room > 0 ? (window.scrollY / room) * 100 : 0) + '%';
    };
    window.addEventListener('scroll', () => {
      paintProgress();
      track.classList.add('show');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => track.classList.remove('show'), 900);
    }, { passive: true });
    window.addEventListener('resize', paintProgress, { passive: true });
    paintProgress();
  }

  const toggle = qs('.menu-btn');
  const nav = qs('#site-nav');
  if (toggle && nav) {
    const compact = window.matchMedia('(max-width: 820px)');
    const syncInert = () => {
      const hidden = compact.matches && !nav.classList.contains('open');
      nav.toggleAttribute('inert', hidden);
      if (hidden) nav.setAttribute('aria-hidden', 'true'); else nav.removeAttribute('aria-hidden');
    };
    const setMenu = open => {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      nav.classList.toggle('open', open);
      syncInert();
    };
    compact.addEventListener('change', () => setMenu(false));
    syncInert();
    toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
    qsa('a', nav).forEach(a => a.addEventListener('click', () => setMenu(false)));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
    document.addEventListener('click', e => {
      if (nav.classList.contains('open') && !nav.contains(e.target) && !toggle.contains(e.target)) setMenu(false);
    });
  }
})();

// Live Roblox API + Founder site_games & site_groups polling (every 15 seconds).
(() => {
  const POLL_MS = 15_000;
  const HIDDEN_LABEL = '__hidden__';
  const fmt = n => {
    const v = Number(n) || 0, a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
    return String(Math.round(v));
  };
  const safeHttps = u => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : '#');
  const chunk = (arr, size) => {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  };

  const dataEl = document.getElementById('rushed-live-data');
  if (!dataEl) return;

  let config;
  try { config = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return; }

  const branches = new Map((config.branches || []).map(b => [String(b.id), {
    ...b,
    id: String(b.id),
    gameIds: Array.isArray(b.gameIds) ? b.gameIds.map(String) : [],
  }]));
  const games = new Map((config.games || []).map(g => [String(g.universeId), { ...g, universeId: String(g.universeId) }]));
  const baseGameIds = new Set((config.games || []).filter(g => g.base !== false).map(g => String(g.universeId)));
  const hiddenGameIds = new Set();
  const activeSiteGameIds = new Set();

  const fetchJson = async (url, headers = {}) => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 10_000) : 0;
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: ctrl ? ctrl.signal : undefined });
      if (!res.ok) throw new Error(String(res.status));
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const buildGameCard = (g, isSiteGame = true) => {
    const url = safeHttps(g.url || (g.placeId ? `https://www.roblox.com/games/${g.placeId}` : '#'));
    const card = document.createElement('article');
    card.className = 'bgame-card';
    card.dataset.universeId = String(g.universeId);
    if (isSiteGame) card.dataset.siteGame = '1';
    if (g.branchId) card.dataset.branchId = String(g.branchId);

    const thumbLink = document.createElement('a');
    thumbLink.className = 'bgame-thumb';
    thumbLink.href = url;
    thumbLink.target = '_blank';
    thumbLink.rel = 'noopener noreferrer';
    if (g.thumbUrl && /^https:\/\//i.test(g.thumbUrl)) {
      const img = document.createElement('img');
      img.src = g.thumbUrl;
      img.alt = g.name || 'Roblox Game';
      img.loading = 'lazy';
      thumbLink.appendChild(img);
    } else {
      const ph = document.createElement('div');
      ph.className = 'bgame-placeholder';
      ph.textContent = g.name || 'Roblox Game';
      thumbLink.appendChild(ph);
    }

    const body = document.createElement('div');
    body.className = 'bgame-body';

    const top = document.createElement('div');
    top.className = 'bgame-top';
    const bSpan = document.createElement('span');
    bSpan.className = 'bgame-branch';
    bSpan.textContent = g.branchName || g.label || 'RUSHED';
    const gSpan = document.createElement('span');
    gSpan.className = 'bgame-genre';
    gSpan.dataset.gameGenre = '';
    gSpan.textContent = g.genre || 'Roblox';
    top.append(bSpan, gSpan);

    const h3 = document.createElement('h3');
    const titleA = document.createElement('a');
    titleA.dataset.gameName = '';
    titleA.href = url;
    titleA.target = '_blank';
    titleA.rel = 'noopener noreferrer';
    titleA.textContent = g.name || 'Untitled';
    h3.appendChild(titleA);

    const stats = document.createElement('div');
    stats.className = 'bgame-stats';
    const pSpan = document.createElement('span');
    const pB = document.createElement('b');
    pB.dataset.gamePlaying = '';
    pB.textContent = fmt(g.playing);
    pSpan.append(pB, ' Playing');

    const vSpan = document.createElement('span');
    const vB = document.createElement('b');
    vB.dataset.gameVisits = '';
    vB.textContent = fmt(g.visits);
    vSpan.append(vB, ' Visits');
    stats.append(pSpan, vSpan);

    const playA = document.createElement('a');
    playA.className = 'btn-outline';
    playA.href = url;
    playA.target = '_blank';
    playA.rel = 'noopener noreferrer';
    playA.textContent = 'Play on Roblox';

    body.append(top, h3, stats, playA);
    card.append(thumbLink, body);
    return card;
  };

  const buildHeroBranchRow = b => {
    const row = document.createElement('a');
    row.className = 'hero-branch-row';
    row.href = `branches/#branch-${b.id}`;
    row.dataset.branchId = String(b.id);
    if (b.iconUrl && /^https:\/\//i.test(b.iconUrl)) {
      const img = document.createElement('img');
      img.src = b.iconUrl;
      img.alt = b.name || `Group ${b.id}`;
      row.appendChild(img);
    } else {
      const init = document.createElement('span');
      init.className = 'hb-init';
      init.textContent = (b.name || '?').charAt(0);
      row.appendChild(init);
    }
    const textWrap = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = b.name || `Group ${b.id}`;
    const small = document.createElement('small');
    small.dataset.branchSummary = '';
    const count = Number(b.gamesCount) || 0;
    const mText = b.members != null ? `${Number(b.members).toLocaleString('en-US')} members` : 'Roblox group';
    small.textContent = `${mText} · ${count} public ${count === 1 ? 'game' : 'games'}`;
    textWrap.append(title, small);
    row.appendChild(textWrap);
    return row;
  };

  const buildBranchCard = (b, branchGames = []) => {
    const sec = document.createElement('section');
    sec.className = 'branch-card';
    sec.id = `branch-${b.id}`;
    sec.dataset.branchId = String(b.id);

    const head = document.createElement('div');
    head.className = 'branch-head';

    const idBox = document.createElement('div');
    idBox.className = 'branch-id';
    if (b.iconUrl && /^https:\/\//i.test(b.iconUrl)) {
      const img = document.createElement('img');
      img.className = 'branch-icon';
      img.src = b.iconUrl;
      img.alt = `${b.name || `Group ${b.id}`} logo`;
      img.loading = 'lazy';
      idBox.appendChild(img);
    } else {
      const fb = document.createElement('div');
      fb.className = 'branch-icon branch-icon-fallback';
      fb.textContent = (b.name || '?').charAt(0);
      idBox.appendChild(fb);
    }
    const infoDiv = document.createElement('div');
    const tag = document.createElement('span');
    tag.className = 'branch-tag';
    tag.textContent = `RUSHED branch · Group #${b.id}`;
    const h2 = document.createElement('h2');
    h2.textContent = b.name || `Group ${b.id}`;
    const desc = document.createElement('p');
    desc.className = 'branch-desc';
    desc.textContent = b.description || 'One of the RUSHED dev groups.';
    infoDiv.append(tag, h2, desc);
    idBox.appendChild(infoDiv);

    const side = document.createElement('div');
    side.className = 'branch-side';
    const metrics = document.createElement('div');
    metrics.className = 'branch-metrics';

    const mSpan = document.createElement('span');
    const mB = document.createElement('b');
    mB.dataset.branchMembers = '';
    mB.textContent = b.members != null ? Number(b.members).toLocaleString('en-US') : '—';
    mSpan.append(mB, ' Members');

    const gSpan = document.createElement('span');
    gSpan.dataset.branchGamesMetric = '';
    const gB = document.createElement('b');
    gB.dataset.branchGamesCount = '';
    gB.textContent = String(branchGames.length);
    gSpan.append(gB, ` Public ${branchGames.length === 1 ? 'Game' : 'Games'}`);

    const oSpan = document.createElement('span');
    const oB = document.createElement('b');
    oB.textContent = `@${b.owner || ''}`;
    oSpan.append(oB, ' Lead');

    metrics.append(mSpan, gSpan, oSpan);

    const openA = document.createElement('a');
    openA.className = 'btn-solid';
    openA.href = safeHttps(b.url || `https://www.roblox.com/communities/${b.id}`);
    openA.target = '_blank';
    openA.rel = 'noopener noreferrer';
    openA.textContent = 'Open the Roblox group';
    side.append(metrics, openA);

    head.append(idBox, side);

    const wrap = document.createElement('div');
    wrap.className = 'branch-games-wrap';
    const subhead = document.createElement('div');
    subhead.className = 'branch-subhead';
    const shL = document.createElement('span');
    shL.textContent = 'Public games';
    const shR = document.createElement('span');
    shR.dataset.branchSubheadCount = '';
    shR.textContent = `${branchGames.length} listed on Roblox`;
    subhead.append(shL, shR);
    wrap.appendChild(subhead);

    if (branchGames.length) {
      const grid = document.createElement('div');
      grid.className = 'bgame-grid';
      branchGames.forEach(g => grid.appendChild(buildGameCard(g, false)));
      wrap.appendChild(grid);
    } else {
      const empty = document.createElement('p');
      empty.className = 'branch-empty';
      empty.textContent = `No public games in ${b.name || `Group ${b.id}`} yet. They'll show up here once they're public on Roblox.`;
      wrap.appendChild(empty);
    }

    sec.append(head, wrap);
    return sec;
  };

  const applyBranchIconToDom = (id, iconUrl, name) => {
    if (!iconUrl || !/^https:\/\//i.test(iconUrl)) return false;
    let healed = false;
    document.querySelectorAll(`.hero-branch-row[data-branch-id="${id}"] .hb-init`).forEach(el => {
      const img = document.createElement('img');
      img.src = iconUrl;
      img.alt = name || `Group ${id}`;
      el.replaceWith(img);
      healed = true;
    });
    document.querySelectorAll(`.branch-card[data-branch-id="${id}"] .branch-icon-fallback`).forEach(el => {
      const img = document.createElement('img');
      img.className = 'branch-icon';
      img.src = iconUrl;
      img.alt = `${name || `Group ${id}`} logo`;
      img.loading = 'lazy';
      el.replaceWith(img);
      healed = true;
    });
    return healed;
  };

  const updateBranchEmptyState = (id, b) => {
    document.querySelectorAll(`.branch-card[data-branch-id="${id}"]`).forEach(card => {
      const wrap = card.querySelector('.branch-games-wrap');
      if (!wrap) return;
      const grid = wrap.querySelector('.bgame-grid');
      if (grid && grid.querySelectorAll('.bgame-card').length === 0) {
        grid.remove();
        if (!wrap.querySelector('.branch-empty')) {
          const empty = document.createElement('p');
          empty.className = 'branch-empty';
          empty.textContent = `No public games in ${b?.name || `Group ${id}`} yet. They'll show up here once they're public on Roblox.`;
          wrap.appendChild(empty);
        }
      }
    });
  };

  const removeGameFromDomAndState = uid => {
    games.delete(uid);
    document.querySelectorAll(`.bgame-card[data-universe-id="${uid}"]`).forEach(el => el.remove());
    branches.forEach((b, bid) => {
      if (Array.isArray(b.gameIds) && b.gameIds.includes(uid)) {
        b.gameIds = b.gameIds.filter(x => x !== uid);
        b.gamesCount = b.gameIds.length;
        updateBranchEmptyState(bid, b);
      } else {
        // Also check DOM cards inside branch-card in case gameIds wasn't populated
        const card = document.querySelector(`.branch-card[data-branch-id="${bid}"]`);
        if (card) {
          const remaining = card.querySelectorAll('.bgame-card').length;
          if (remaining < (Number(b.gamesCount) || 0)) {
            b.gamesCount = remaining;
            updateBranchEmptyState(bid, b);
          }
        }
      }
    });
  };

  const healMissingGroupIcons = async () => {
    const needIds = [];
    branches.forEach((b, id) => {
      const hasFallback = !!(
        document.querySelector(`.hero-branch-row[data-branch-id="${id}"] .hb-init`) ||
        document.querySelector(`.branch-card[data-branch-id="${id}"] .branch-icon-fallback`)
      );
      if (hasFallback) {
        if (b.iconUrl && /^https:\/\//i.test(b.iconUrl)) {
          applyBranchIconToDom(id, b.iconUrl, b.name);
        } else {
          needIds.push(id);
        }
      }
    });
    if (!needIds.length) return false;
    let healed = false;
    for (const batch of chunk(needIds, 100)) {
      try {
        const res = await fetchJson(`https://thumbnails.roproxy.com/v1/groups/icons?groupIds=${encodeURIComponent(batch.join(','))}&size=150x150&format=Png&isCircular=false`);
        for (const item of (res?.data || [])) {
          const id = String(item.targetId || '');
          const imgUrl = item.imageUrl;
          const b = branches.get(id);
          if (b && imgUrl && /^https:\/\//i.test(imgUrl)) {
            b.iconUrl = imgUrl;
            if (applyBranchIconToDom(id, imgUrl, b.name)) healed = true;
          }
        }
      } catch (e) {}
    }
    return healed;
  };

  const fetchGamesByUniverseIds = async (uids, branchName, branchUrl, branchId = null) => {
    const clean = [...new Set(uids.map(String).filter(Boolean))];
    if (!clean.length) return [];
    const results = [];
    for (const batch of chunk(clean, 50)) {
      const param = encodeURIComponent(batch.join(','));
      const [det, thumbs, icons] = await Promise.all([
        fetchJson(`https://games.roproxy.com/v1/games?universeIds=${param}`).catch(() => ({ data: [] })),
        fetchJson(`https://thumbnails.roproxy.com/v1/games/multiget/thumbnails?universeIds=${param}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false`).catch(() => ({ data: [] })),
        fetchJson(`https://thumbnails.roproxy.com/v1/games/icons?universeIds=${param}&size=256x256&format=Png&isCircular=false`).catch(() => ({ data: [] })),
      ]);
      const tMap = new Map((thumbs?.data || []).map(t => [String(t.universeId), t.thumbnails?.[0]?.imageUrl || null]));
      const iMap = new Map((icons?.data || []).map(i => [String(i.targetId), i.imageUrl || null]));
      for (const d of (det?.data || [])) {
        const uid = String(d.id);
        results.push({
          universeId: uid,
          placeId: String(d.rootPlaceId || ''),
          name: d.name || 'Untitled',
          label: branchName || 'RUSHED',
          branchName: branchName || 'RUSHED',
          branchUrl: branchUrl || '',
          branchId,
          genre: d.genre_l2 || d.genre_l1 || d.genre || 'Roblox',
          playing: Number(d.playing) || 0,
          visits: Number(d.visits) || 0,
          thumbUrl: tMap.get(uid) || iMap.get(uid) || null,
          url: `https://www.roblox.com/games/${d.rootPlaceId}`,
          base: true,
        });
      }
    }
    return results.sort((a, b) => b.playing - a.playing || b.visits - a.visits);
  };

  const syncSiteGamesFromSupabase = async () => {
    if (!config.supabaseUrl || !config.supabaseAnonKey) return false;
    try {
      const base = config.supabaseUrl.replace(/\/$/, '');
      const rows = await fetchJson(
        `${base}/rest/v1/site_games?select=universe_id,place_id,name,label,url,genre,thumb_url&order=created_at.desc`,
        { apikey: config.supabaseAnonKey, Authorization: `Bearer ${config.supabaseAnonKey}` }
      );
      if (!Array.isArray(rows)) return false;

      hiddenGameIds.clear();
      activeSiteGameIds.clear();
      const addedUids = [];
      let changed = false;

      for (const r of rows) {
        const uid = String(r.universe_id || '');
        if (!uid) continue;
        if (r.label === HIDDEN_LABEL) {
          hiddenGameIds.add(uid);
          if (games.has(uid) || document.querySelector(`.bgame-card[data-universe-id="${uid}"]`)) {
            removeGameFromDomAndState(uid);
            changed = true;
          }
          continue;
        }
        activeSiteGameIds.add(uid);
        if (!games.has(uid)) {
          const entry = {
            universeId: uid,
            placeId: String(r.place_id || ''),
            name: r.name || 'Untitled',
            label: r.label || 'RUSHED',
            branchName: r.label || 'RUSHED',
            url: r.url || (r.place_id ? `https://www.roblox.com/games/${r.place_id}` : '#'),
            genre: r.genre || 'Roblox',
            thumbUrl: r.thumb_url || null,
            playing: 0,
            visits: 0,
            base: false,
            branchId: null,
          };
          games.set(uid, entry);
          addedUids.push(uid);
          changed = true;
        }
      }

      // Remove any dynamically added site_games that a founder deleted from Supabase.
      const branchOwnedIds = new Set();
      branches.forEach(b => (b.gameIds || []).forEach(id => branchOwnedIds.add(String(id))));
      for (const [uid] of [...games.entries()]) {
        if (!baseGameIds.has(uid) && !branchOwnedIds.has(uid) && !activeSiteGameIds.has(uid)) {
          games.delete(uid);
          document.querySelectorAll(`.bgame-card[data-universe-id="${uid}"][data-site-game="1"]`).forEach(el => el.remove());
          changed = true;
        }
      }

      // Fetch thumbnails if any newly added game is missing one.
      const needThumb = addedUids.filter(uid => !games.get(uid)?.thumbUrl);
      if (needThumb.length) {
        try {
          const th = await fetchJson(`https://thumbnails.roproxy.com/v1/games/multiget/thumbnails?universeIds=${encodeURIComponent(needThumb.join(','))}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false`);
          for (const item of (th.data || [])) {
            const g = games.get(String(item.universeId));
            const imgUrl = item.thumbnails?.[0]?.imageUrl;
            if (g && imgUrl) g.thumbUrl = imgUrl;
          }
        } catch (e) {}
      }

      // Insert cards for newly discovered site_games into every main games grid on this page.
      if (addedUids.length) {
        document.querySelectorAll('.bgame-grid[data-all-games="1"]').forEach(grid => {
          for (const uid of addedUids) {
            if (grid.querySelector(`.bgame-card[data-universe-id="${uid}"]`)) continue;
            grid.prepend(buildGameCard(games.get(uid), true));
          }
        });
      }
      return changed || true;
    } catch (e) {
      return false;
    }
  };

  const syncSiteGroupsFromSupabase = async () => {
    if (!config.showGroups) return false; // groups are switched off in build.mjs
    let updated = false;
    if (config.supabaseUrl && config.supabaseAnonKey) {
      try {
        const base = config.supabaseUrl.replace(/\/$/, '');
        let rows = await fetchJson(
          `${base}/rest/v1/site_groups?select=group_id,name,owner,description,url,icon_url&order=created_at.asc`,
          { apikey: config.supabaseAnonKey, Authorization: `Bearer ${config.supabaseAnonKey}` }
        );
        if (Array.isArray(rows)) {
          rows = rows.filter(r => !['35022311', '1054269862'].includes(String(r.group_id)));
          const remoteById = new Map(rows.map(r => [String(r.group_id), r]));

          // 1. Remove deleted groups + their games immediately.
          const deletedIds = [...branches.keys()].filter(id => !remoteById.has(id));
          if (deletedIds.length) {
            const removedGameCandidates = new Set();
            for (const id of deletedIds) {
              const b = branches.get(id);
              (b?.gameIds || []).forEach(uid => removedGameCandidates.add(String(uid)));
              games.forEach((g, uid) => { if (String(g.branchId || '') === id) removedGameCandidates.add(uid); });
              branches.delete(id);
              document.querySelectorAll(`.hero-branch-row[data-branch-id="${id}"], .branch-card[data-branch-id="${id}"]`).forEach(el => el.remove());
              updated = true;
            }
            const remainingBranchGames = new Set();
            branches.forEach(b => (b.gameIds || []).forEach(uid => remainingBranchGames.add(String(uid))));
            for (const uid of removedGameCandidates) {
              if (!remainingBranchGames.has(uid) && !activeSiteGameIds.has(uid)) {
                games.delete(uid);
                baseGameIds.delete(uid);
                document.querySelectorAll(`.bgame-card[data-universe-id="${uid}"]`).forEach(el => el.remove());
              }
            }
          }

          // 2. Heal existing branches if Supabase has an icon_url and DOM shows fallback.
          for (const [id, r] of remoteById.entries()) {
            const existing = branches.get(id);
            if (existing) {
              if (!existing.iconUrl && r.icon_url && /^https:\/\//i.test(r.icon_url)) {
                existing.iconUrl = r.icon_url;
                if (applyBranchIconToDom(id, existing.iconUrl, existing.name || r.name)) updated = true;
              }
              continue;
            }

            // 3. Add newly created groups with live icon, member count, and public games.
            const [gInfo, icRes, gmRes] = await Promise.all([
              fetchJson(`https://groups.roproxy.com/v1/groups/${encodeURIComponent(id)}`).catch(() => null),
              fetchJson(`https://thumbnails.roproxy.com/v1/groups/icons?groupIds=${encodeURIComponent(id)}&size=150x150&format=Png&isCircular=false`).catch(() => null),
              fetchJson(`https://games.roproxy.com/v2/groups/${encodeURIComponent(id)}/games?accessFilter=Public&limit=50&sortOrder=Desc`).catch(() => ({ data: [] })),
            ]);

            const groupUrl = /^https:\/\/www\.roblox\.com\//.test(r.url || '') ? r.url : `https://www.roblox.com/communities/${id}`;
            const groupName = (gInfo && gInfo.name) || r.name || `Group ${id}`;
            const groupOwner = (r.owner || '').trim() || (gInfo && gInfo.owner && gInfo.owner.username) || '';
            const groupDesc = (r.description || '').trim() || (gInfo && gInfo.description && gInfo.description.trim()) || 'One of the RUSHED dev groups.';
            const iconUrl = (icRes?.data?.[0]?.imageUrl && /^https:\/\//i.test(icRes.data[0].imageUrl))
              ? icRes.data[0].imageUrl
              : (/^https:\/\//i.test(r.icon_url || '') ? r.icon_url : null);
            const members = typeof gInfo?.memberCount === 'number' ? gInfo.memberCount : null;

            const uids = (gmRes?.data || [])
              .map(x => String(x.id))
              .filter(uid => uid && !hiddenGameIds.has(uid));
            const branchGames = (await fetchGamesByUniverseIds(uids, groupName, groupUrl, id))
              .filter(g => !hiddenGameIds.has(g.universeId));

            const newBranch = {
              id,
              name: groupName,
              owner: groupOwner,
              description: groupDesc,
              url: groupUrl,
              iconUrl,
              members,
              gamesCount: branchGames.length,
              gameIds: branchGames.map(g => g.universeId),
            };
            branches.set(id, newBranch);

            document.querySelectorAll('.hero-branch-list').forEach(list => {
              if (!list.querySelector(`.hero-branch-row[data-branch-id="${id}"]`)) {
                list.appendChild(buildHeroBranchRow(newBranch));
              }
            });
            document.querySelectorAll('.branches-stack').forEach(stack => {
              if (!stack.querySelector(`.branch-card[data-branch-id="${id}"]`)) {
                stack.appendChild(buildBranchCard(newBranch, branchGames));
              }
            });
            for (const g of branchGames) {
              if (!games.has(g.universeId)) {
                games.set(g.universeId, g);
                baseGameIds.add(g.universeId);
                document.querySelectorAll('.bgame-grid[data-all-games="1"]').forEach(grid => {
                  if (!grid.querySelector(`.bgame-card[data-universe-id="${g.universeId}"]`)) {
                    grid.appendChild(buildGameCard(g, false));
                  }
                });
              }
            }
            updated = true;
          }
        }
      } catch (e) {}
    }

    // Heal any remaining .hb-init or .branch-icon-fallback icons via thumbnails.roproxy.com.
    if (await healMissingGroupIcons()) updated = true;
    return updated;
  };

  const paintDom = () => {
    let totalPlaying = 0, totalVisits = 0, totalMembers = 0;
    games.forEach(g => {
      totalPlaying += Number(g.playing) || 0;
      totalVisits += Number(g.visits) || 0;
    });
    branches.forEach(b => {
      totalMembers += Number(b.members) || 0;
    });

    document.querySelectorAll('[data-sstat="playing"]').forEach(el => {
      el.innerHTML = `<i class="live-dot" aria-hidden="true"></i>${totalPlaying.toLocaleString('en-US')}`;
    });
    document.querySelectorAll('[data-sstat="visits"]').forEach(el => {
      el.textContent = fmt(totalVisits);
    });
    document.querySelectorAll('[data-sstat="members"]').forEach(el => {
      el.textContent = totalMembers.toLocaleString('en-US');
    });
    document.querySelectorAll('[data-sstat="games"]').forEach(el => {
      el.textContent = String(games.size);
    });
    document.querySelectorAll('[data-sstat-label="games"]').forEach(el => {
      el.textContent = `Public ${games.size === 1 ? 'game' : 'games'}`;
    });
    document.querySelectorAll('[data-sstat="groups"]').forEach(el => {
      el.textContent = String(branches.size);
    });
    document.querySelectorAll('[data-sstat-label="groups"]').forEach(el => {
      el.textContent = `Roblox ${branches.size === 1 ? 'group' : 'groups'}`;
    });

    document.querySelectorAll('[data-hero-groups-summary]').forEach(el => {
      el.textContent = `${branches.size} ${branches.size === 1 ? 'group' : 'groups'} · ${totalMembers.toLocaleString('en-US')} members`;
    });
    document.querySelectorAll('[data-hero-games-summary]').forEach(el => {
      el.textContent = `${games.size} public ${games.size === 1 ? 'game' : 'games'} live across branches`;
    });

    branches.forEach((b, id) => {
      const count = Number(b.gamesCount) || 0;
      document.querySelectorAll(`.branch-card[data-branch-id="${id}"] [data-branch-members]`).forEach(el => {
        if (b.members != null) el.textContent = Number(b.members).toLocaleString('en-US');
      });
      document.querySelectorAll(`.branch-card[data-branch-id="${id}"] [data-branch-games-metric]`).forEach(el => {
        el.innerHTML = `<b data-branch-games-count>${count}</b> Public ${count === 1 ? 'Game' : 'Games'}`;
      });
      document.querySelectorAll(`.branch-card[data-branch-id="${id}"] [data-branch-subhead-count]`).forEach(el => {
        el.textContent = `${count} listed on Roblox`;
      });
      document.querySelectorAll(`.hero-branch-row[data-branch-id="${id}"] [data-branch-summary]`).forEach(el => {
        const mText = b.members != null ? `${Number(b.members).toLocaleString('en-US')} members` : 'Roblox group';
        el.textContent = `${mText} · ${count} public ${count === 1 ? 'game' : 'games'}`;
      });
    });

    games.forEach((g, uid) => {
      document.querySelectorAll(`.bgame-card[data-universe-id="${uid}"]`).forEach(card => {
        const pEl = card.querySelector('[data-game-playing]');
        const vEl = card.querySelector('[data-game-visits]');
        const nEl = card.querySelector('[data-game-name]');
        const gEl = card.querySelector('[data-game-genre]');
        if (pEl) pEl.textContent = fmt(g.playing);
        if (vEl) vEl.textContent = fmt(g.visits);
        if (nEl && g.name) nEl.textContent = g.name;
        if (gEl && g.genre) gEl.textContent = g.genre;
      });
    });
  };

  let inFlight = false;
  const refreshLive = async () => {
    if (inFlight || document.hidden) return;
    inFlight = true;
    let updatedAny = false;
    try {
      if (await syncSiteGamesFromSupabase()) updatedAny = true;
      if (await syncSiteGroupsFromSupabase()) updatedAny = true;

      const universeIds = [...games.keys()];
      for (const batch of chunk(universeIds, 50)) {
        try {
          const det = await fetchJson(`https://games.roproxy.com/v1/games?universeIds=${encodeURIComponent(batch.join(','))}`);
          for (const d of (det.data || [])) {
            const uid = String(d.id);
            const cur = games.get(uid);
            if (!cur) continue;
            cur.playing = Number(d.playing) || 0;
            cur.visits = Number(d.visits) || 0;
            if (d.name) cur.name = d.name;
            const genre = d.genre_l2 || d.genre_l1 || d.genre;
            if (genre) cur.genre = genre;
            updatedAny = true;
          }
        } catch (e) {}
      }

      for (const id of [...branches.keys()]) {
        try {
          const g = await fetchJson(`https://groups.roproxy.com/v1/groups/${encodeURIComponent(id)}`);
          const cur = branches.get(id);
          if (cur && typeof g?.memberCount === 'number') {
            cur.members = g.memberCount;
            updatedAny = true;
          }
        } catch (e) {}
      }

      if (updatedAny) {
        paintDom();
      }
    } finally {
      inFlight = false;
    }
  };

  refreshLive();
  setInterval(refreshLive, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshLive();
  });
})();

// Playverse-inspired motion: scroll reveals, number count-ups, cursor spotlight/tilt, and Midnight Blue starfield canvas.
(() => {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 1. Staggered Scroll Reveals (.rv -> .rv.in)
  const revealTargets = Array.from(document.querySelectorAll('.rsec-head, .rgrid-3 .rcard, .rgrid-2 .rcard, .bgame-card, .branch-card, .fcard, .rband, .side-card'));
  if (!reduced && 'IntersectionObserver' in window && revealTargets.length) {
    // Assign neat stagger delays within sibling grids
    const siblingCounters = new WeakMap();
    for (const node of revealTargets) {
      const parent = node.parentElement || document.body;
      const idx = siblingCounters.get(parent) || 0;
      siblingCounters.set(parent, idx + 1);
      node.classList.add('rv');
      node.style.setProperty('--d', `${Math.min(idx, 6) * 65}ms`);
    }
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      }
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    revealTargets.forEach(n => io.observe(n));

    // Watch for dynamically added site_games cards so they reveal smoothly too
    const mo = new MutationObserver(muts => {
      for (const m of muts) {
        m.addedNodes.forEach(n => {
          if (n.nodeType === 1 && n.matches && n.matches('.bgame-card') && !n.classList.contains('rv')) {
            n.classList.add('rv');
            requestAnimationFrame(() => n.classList.add('in'));
          }
        });
      }
    });
    document.querySelectorAll('.bgame-grid[data-all-games="1"]').forEach(g => mo.observe(g, { childList: true }));
  }

  // 2. Smooth Studio Totals Number Count-Up (syncs with loader vanish)
  const parseCompact = text => {
    const clean = String(text || '').replace(/,/g, '').trim();
    const m = clean.match(/^([\d.]+)\s*([KMB])?$/i);
    if (!m) return null;
    const base = parseFloat(m[1]);
    const unit = (m[2] || '').toUpperCase();
    const mult = unit === 'B' ? 1e9 : unit === 'M' ? 1e6 : unit === 'K' ? 1e3 : 1;
    return { value: base * mult, unit, decimals: m[1].includes('.') ? m[1].split('.')[1].length : 0 };
  };
  const formatCompact = (val, spec) => {
    if (spec.unit === 'B') return (val / 1e9).toFixed(spec.decimals) + 'B';
    if (spec.unit === 'M') return (val / 1e6).toFixed(spec.decimals) + 'M';
    if (spec.unit === 'K') return (val / 1e3).toFixed(spec.decimals) + 'K';
    return Math.round(val).toLocaleString('en-US');
  };
  const runCountUps = () => {
    if (reduced) return;
    document.querySelectorAll('[data-sstat]').forEach((el, idx) => {
      const key = el.getAttribute('data-sstat');
      const spec = parseCompact(el.textContent);
      if (!spec || spec.value <= 0) return;
      const isLive = key === 'playing';
      const duration = 950 + idx * 120;
      const start = performance.now();
      const step = now => {
        const p = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - p, 3);
        const cur = formatCompact(spec.value * eased, spec);
        if (isLive) el.innerHTML = `<i class="live-dot" aria-hidden="true"></i>${cur}`;
        else el.textContent = cur;
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  };
  if (document.documentElement.classList.contains('is-loading')) {
    window.addEventListener('rushed:ready', () => setTimeout(runCountUps, 240), { once: true });
  } else {
    runCountUps();
  }

  // 3. RAF-Throttled Cursor Spotlight Glow, Magnetic Buttons & 3D Card Tilt (zero scroll jank)
  const finePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  if (!reduced && finePointer) {
    const spotSelector = '.sstat, .rgrid-3 .rcard, .bgame-card, .branch-card, .rband, .hero-panel';
    const magSelector = '.btn-solid, .btn-outline, .nav .nav-cta';
    let lastEvent = null, moveRaf = 0;

    const applyPointer = () => {
      moveRaf = 0;
      const e = lastEvent;
      if (!e) return;
      const target = e.target;
      if (!target || !target.closest) return;

      const card = target.closest(spotSelector);
      if (card) {
        const r = card.getBoundingClientRect();
        const x = e.clientX - r.left;
        const y = e.clientY - r.top;
        card.style.setProperty('--gx', `${x.toFixed(0)}px`);
        card.style.setProperty('--gy', `${y.toFixed(0)}px`);
        if (card.classList.contains('bgame-card')) {
          const rx = ((y / r.height) - 0.5) * -5;
          const ry = ((x / r.width) - 0.5) * 6;
          card.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
          card.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
          card.classList.add('pv-tilting');
        }
      }

      const fcard = target.closest('.fcard');
      if (fcard) {
        const r = fcard.getBoundingClientRect();
        const nx = (e.clientX - r.left) / r.width - 0.5;
        const ny = (e.clientY - r.top) / r.height - 0.5;
        fcard.style.setProperty('--rx', `${(-ny * 5).toFixed(2)}deg`);
        fcard.style.setProperty('--ry', `${(nx * 6).toFixed(2)}deg`);
        fcard.style.setProperty('--px', `${(-nx * 12).toFixed(1)}px`);
        fcard.style.setProperty('--py', `${(-ny * 8).toFixed(1)}px`);
        fcard.classList.add('pv-tilting');
      }

      const btn = target.closest(magSelector);
      if (btn) {
        const r = btn.getBoundingClientRect();
        const mx = ((e.clientX - r.left) / r.width - 0.5) * 9;
        const my = ((e.clientY - r.top) / r.height - 0.5) * 7;
        btn.style.setProperty('--mx', `${mx.toFixed(1)}px`);
        btn.style.setProperty('--my', `${my.toFixed(1)}px`);
        btn.classList.add('pv-mag');
      }
    };

    document.addEventListener('pointermove', e => {
      lastEvent = e;
      if (!moveRaf) moveRaf = requestAnimationFrame(applyPointer);
    }, { passive: true });

    document.addEventListener('pointerout', e => {
      const card = e.target && e.target.closest ? e.target.closest('.bgame-card, .fcard') : null;
      if (card && (!e.relatedTarget || !card.contains(e.relatedTarget))) {
        card.classList.remove('pv-tilting');
        card.style.removeProperty('--rx');
        card.style.removeProperty('--ry');
        card.style.removeProperty('--px');
        card.style.removeProperty('--py');
      }
      const btn = e.target && e.target.closest ? e.target.closest(magSelector) : null;
      if (btn && (!e.relatedTarget || !btn.contains(e.relatedTarget))) {
        btn.classList.remove('pv-mag');
        btn.style.removeProperty('--mx');
        btn.style.removeProperty('--my');
      }
    }, { passive: true });
  }

  // 4. Scroll-Aware Header + Pause Canvas While Actively Scrolling (native GPU compositor scroll)
  const headerEl = document.querySelector('.header');
  let isScrolling = false, scrollStopTimer = 0, lastScrolled = false;
  const onScroll = () => {
    const scrolled = (window.scrollY || 0) > 24;
    if (headerEl && scrolled !== lastScrolled) {
      lastScrolled = scrolled;
      headerEl.classList.toggle('is-scrolled', scrolled);
    }
    isScrolling = true;
    clearTimeout(scrollStopTimer);
    scrollStopTimer = setTimeout(() => { isScrolling = false; }, 140);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // 5. Smooth Page Transition Fade on Internal Navigation
  if (!reduced) {
    document.addEventListener('click', e => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const href = a.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      try {
        const dest = new URL(a.href, location.href);
        if (dest.origin !== location.origin || (dest.pathname === location.pathname && dest.search === location.search)) return;
        e.preventDefault();
        document.documentElement.classList.add('is-leaving');
        setTimeout(() => { location.href = dest.href; }, 160);
      } catch (err) {}
    });
    window.addEventListener('pageshow', () => {
      document.documentElement.classList.remove('is-leaving');
    });
  }

  // 6. Ultra-Lightweight Midnight Blue Starfield & Light Streaks Canvas (1x DPR, 30fps cap, pauses during scroll)
  const canvas = document.querySelector('.mb-particles');
  if (canvas && !reduced) {
    const ctx = canvas.getContext('2d', { alpha: true });
    if (ctx) {
      let W = 0, H = 0;
      const resize = () => {
        W = window.innerWidth;
        H = window.innerHeight;
        canvas.width = W;
        canvas.height = H;
      };
      resize();
      window.addEventListener('resize', resize, { passive: true });

      const rand = (a, b) => a + Math.random() * (b - a);
      const stars = Array.from({ length: 48 }, () => ({
        x: Math.random() * (W || 1200),
        y: Math.random() * (H || 800),
        r: rand(0.7, 1.9),
        vy: rand(-0.28, -0.07),
        vx: rand(-0.1, 0.1),
        ph: rand(0, Math.PI * 2),
        sp: rand(0.02, 0.05),
        color: Math.random() < 0.38 ? '#38BDF8' : Math.random() < 0.68 ? '#60A5FA' : '#F8FAFC',
      }));
      const streaks = Array.from({ length: 3 }, () => ({
        x: rand(0, W || 1200),
        y: rand(-H || -600, 0),
        len: rand(70, 140),
        speed: rand(3.2, 5.4),
        alpha: rand(0.16, 0.32),
      }));

      let raf = 0, lastFrame = 0;
      const frame = now => {
        if (document.hidden) { raf = 0; return; }
        raf = requestAnimationFrame(frame);
        if (isScrolling || now - lastFrame < 33) return;
        lastFrame = now;

        ctx.clearRect(0, 0, W, H);

        for (const s of stars) {
          s.x += s.vx;
          s.y += s.vy;
          s.ph += s.sp;
          if (s.y < -10) { s.y = H + 10; s.x = Math.random() * W; }
          if (s.x < -10) s.x = W + 10;
          if (s.x > W + 10) s.x = -10;
          ctx.globalAlpha = 0.22 + 0.56 * (0.5 + 0.5 * Math.sin(s.ph));
          ctx.fillStyle = s.color;
          ctx.fillRect(s.x, s.y, s.r * 1.6, s.r * 1.6);
        }

        ctx.lineCap = 'round';
        ctx.lineWidth = 1.4;
        for (const st of streaks) {
          st.x -= st.speed * 0.65;
          st.y += st.speed;
          if (st.y - st.len > H || st.x + st.len < 0) {
            st.x = rand(W * 0.25, W * 1.25);
            st.y = rand(-H * 0.5, -40);
            st.len = rand(70, 140);
          }
          ctx.globalAlpha = st.alpha;
          ctx.strokeStyle = '#38BDF8';
          ctx.beginPath();
          ctx.moveTo(st.x, st.y);
          ctx.lineTo(st.x + st.len * 0.65, st.y - st.len);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      };
      raf = requestAnimationFrame(frame);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !raf) raf = requestAnimationFrame(frame);
      });
    }
  }
})();
