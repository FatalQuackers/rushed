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
    const dark = root.getAttribute('data-theme') === 'dark';
    themeBtn.setAttribute('aria-pressed', String(dark));
    themeBtn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  };
  if (themeBtn) {
    paintThemeBtn();
    themeBtn.addEventListener('click', () => {
      const dark = root.getAttribute('data-theme') !== 'dark';
      if (dark) root.setAttribute('data-theme', 'dark'); else root.removeAttribute('data-theme');
      try { localStorage.setItem('rushed-theme', dark ? 'dark' : 'light'); } catch (e) {}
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

// Live Roblox API polling (every 15 seconds) + relative timestamp on studio totals.
(() => {
  const POLL_MS = 15_000;
  const fmt = n => {
    const v = Number(n) || 0, a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
    return String(Math.round(v));
  };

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
  const universeIds = [...games.keys()];
  const branchIds = [...branches.keys()];

  const fetchJson = async url => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 10_000) : 0;
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl ? ctrl.signal : undefined });
      if (!res.ok) throw new Error(String(res.status));
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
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

    document.querySelectorAll('[data-hero-groups-summary]').forEach(el => {
      el.textContent = `${branches.size} groups · ${totalMembers.toLocaleString('en-US')} members`;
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
        if (pEl) pEl.textContent = fmt(g.playing);
        if (vEl) vEl.textContent = fmt(g.visits);
        if (nEl && g.name) nEl.textContent = g.name;
      });
    });
  };

  let inFlight = false;
  const refreshLive = async () => {
    if (inFlight || document.hidden) return;
    inFlight = true;
    let updatedAny = false;
    try {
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
