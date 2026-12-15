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

// Live Roblox API + Founder site_games polling (every 15 seconds) + relative timestamp.
(() => {
  const POLL_MS = 15_000;
  const fmt = n => {
    const v = Number(n) || 0, a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
    return String(Math.round(v));
  };
  const safeHttps = u => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : '#');

  const paintUpdatedTimes = () => {
    document.querySelectorAll('time[data-updated]').forEach(t => {
      const dt = new Date(t.getAttribute('datetime'));
      if (Number.isNaN(dt.getTime())) return;
      const secs = Math.max(0, Math.round((Date.now() - dt.getTime()) / 1000));
      if (secs < 5) t.textContent = 'updated just now';
      else if (secs < 60) t.textContent = `updated ${secs}s ago`;
      else if (secs < 3600) t.textContent = `updated ${Math.round(secs / 60)} min ago`;
      else if (secs < 86400) t.textContent = `updated ${Math.round(secs / 3600)} h ago`;
      else t.textContent = `updated ${dt.toLocaleDateString()}`;
    });
  };
  paintUpdatedTimes();

  const dataEl = document.getElementById('rushed-live-data');
  if (!dataEl) return;

  let config;
  try { config = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return; }

  const branches = new Map((config.branches || []).map(b => [String(b.id), { ...b }]));
  const games = new Map((config.games || []).map(g => [String(g.universeId), { ...g }]));
  const baseGameIds = new Set((config.games || []).filter(g => g.base !== false).map(g => String(g.universeId)));
  const branchIds = [...branches.keys()];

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

  const buildGameCard = g => {
    const url = safeHttps(g.url || (g.placeId ? `https://www.roblox.com/games/${g.placeId}` : '#'));
    const card = document.createElement('article');
    card.className = 'bgame-card';
    card.dataset.universeId = String(g.universeId);
    card.dataset.siteGame = '1';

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
    bSpan.textContent = g.label || 'RUSHED';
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

  const syncSiteGamesFromSupabase = async () => {
    if (!config.supabaseUrl || !config.supabaseAnonKey) return false;
    try {
      const base = config.supabaseUrl.replace(/\/$/, '');
      const rows = await fetchJson(
        `${base}/rest/v1/site_games?select=universe_id,place_id,name,label,url,genre,thumb_url&order=created_at.desc`,
        { apikey: config.supabaseAnonKey, Authorization: `Bearer ${config.supabaseAnonKey}` }
      );
      if (!Array.isArray(rows)) return false;

      const remoteIds = new Set();
      const addedUids = [];
      for (const r of rows) {
        const uid = String(r.universe_id);
        if (!uid) continue;
        remoteIds.add(uid);
        if (!games.has(uid)) {
          const entry = {
            universeId: uid,
            placeId: String(r.place_id || ''),
            name: r.name || 'Untitled',
            label: r.label || 'RUSHED',
            url: r.url || (r.place_id ? `https://www.roblox.com/games/${r.place_id}` : '#'),
            genre: r.genre || 'Roblox',
            thumbUrl: r.thumb_url || null,
            playing: 0,
            visits: 0,
            base: false,
          };
          games.set(uid, entry);
          addedUids.push(uid);
        }
      }

      // Remove any dynamically added site_games that a founder deleted from Supabase.
      for (const [uid] of [...games.entries()]) {
        if (!baseGameIds.has(uid) && !remoteIds.has(uid)) {
          games.delete(uid);
          document.querySelectorAll(`.bgame-card[data-universe-id="${uid}"][data-site-game="1"]`).forEach(el => el.remove());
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
            grid.prepend(buildGameCard(games.get(uid)));
          }
        });
      }
      return true;
    } catch (e) {
      return false;
    }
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

    document.querySelectorAll('[data-hero-groups-summary]').forEach(el => {
      el.textContent = `${branches.size} groups · ${totalMembers.toLocaleString('en-US')} members`;
    });
    document.querySelectorAll('[data-hero-games-summary]').forEach(el => {
      el.textContent = `${games.size} public ${games.size === 1 ? 'game' : 'games'} live across branches`;
    });

    branches.forEach((b, id) => {
      document.querySelectorAll(`.branch-card[data-branch-id="${id}"] [data-branch-members]`).forEach(el => {
        if (b.members != null) el.textContent = Number(b.members).toLocaleString('en-US');
      });
      document.querySelectorAll(`.hero-branch-row[data-branch-id="${id}"] [data-branch-summary]`).forEach(el => {
        const count = Number(b.gamesCount) || 0;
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

      const universeIds = [...games.keys()];
      if (universeIds.length) {
        try {
          const det = await fetchJson(`https://games.roproxy.com/v1/games?universeIds=${encodeURIComponent(universeIds.join(','))}`);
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

      for (const id of branchIds) {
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
        const nowIso = new Date().toISOString();
        document.querySelectorAll('time[data-updated]').forEach(t => t.setAttribute('datetime', nowIso));
        paintDom();
        paintUpdatedTimes();
      }
    } finally {
      inFlight = false;
    }
  };

  refreshLive();
  setInterval(refreshLive, POLL_MS);
  setInterval(paintUpdatedTimes, 1000);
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
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.includes('dashboard')) return;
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
