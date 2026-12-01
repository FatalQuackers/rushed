// RUSHED scouting dashboard — runs the sign-in, sign-up and dashboard pages.
// Data lives in Supabase. Who can see or change what is enforced by the database
// rules in supabase/setup.sql, so this file only decides what to show.
(() => {
  'use strict';
  const CFG = window.RUSHED_DASH || {};
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const page = document.body.dataset.page;
  const isRecovery = /type=recovery/.test(location.hash);
  const hashError = new URLSearchParams(location.hash.slice(1)).get('error_description');

  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    kids.flat(Infinity).forEach(c => { if (c != null && c !== false && c !== '') n.append(c instanceof Node ? c : document.createTextNode(String(c))); });
    return n;
  };
  const say = (node, text, err = false) => { if (!node) return; node.textContent = text || ''; node.classList.toggle('err', !!err); };
  const busy = async (btn, fn) => { if (btn) btn.disabled = true; try { return await fn(); } finally { if (btn) btn.disabled = false; } };

  /* ---------- theme ---------- */
  const themeBtn = $('#theme-btn');
  if (themeBtn) themeBtn.addEventListener('click', () => {
    const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
    if (dark) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem('rushed-theme', dark ? 'dark' : 'light'); } catch {}
  });

  /* ---------- Supabase ---------- */
  // Accept a pasted dashboard address (supabase.com/dashboard/project/<id>) as well as the API URL.
  const dashRef = String(CFG.supabaseUrl || '').match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dashRef) CFG.supabaseUrl = `https://${dashRef[1]}.supabase.co`;
  const configured = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
  const sb = configured ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
  const dashUrl = new URL(document.body.dataset.root + 'dashboard/', location.href).href;
  $$('#ticket-link').forEach(a => { a.href = CFG.accessTicketUrl || '#'; if (CFG.accessTicketName) a.textContent = CFG.accessTicketName; });
  if (!configured) {
    $('#setup-warn').hidden = false;
    $$('form button[type=submit]').forEach(b => { b.disabled = true; });
    return;
  }
  const friendly = e => {
    const m = (e && (e.message || e.error_description)) || String(e || 'Something went wrong');
    if (/Invalid login credentials/i.test(m)) return 'That email and password don\'t match.';
    if (/Email not confirmed/i.test(m)) return 'Confirm your email first. Check your inbox for the link we sent.';
    if (/User already registered/i.test(m)) return 'There\'s already an account with that email. Sign in instead.';
    if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
    if (/Password should be/i.test(m)) return 'That password is too weak. Use at least 8 characters.';
    if (/Failed to fetch|NetworkError/i.test(m)) return 'Couldn\'t reach the dashboard server. Check your connection.';
    if (/row-level security|permission denied/i.test(m)) return 'You don\'t have permission to do that.';
    if (/provider is not enabled|Unsupported provider/i.test(m)) return 'Discord sign-in isn\'t enabled in Supabase yet (Authentication → Providers → Discord).';
    if (/manual linking is disabled/i.test(m)) return 'Direct Discord linking isn\'t turned on in Supabase yet. Use "LINK WITH /link CODE" instead, or enable Manual Linking in Supabase Auth settings.';
    return m;
  };

  const signInWithDiscord = (btn, msg) => busy(btn, async () => {
    say(msg, 'Opening Discord…');
    const { error } = await sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: dashUrl } });
    if (error) say(msg, friendly(error), true);
  });

  if (page === 'signup') return initSignup();
  initApp();

  /* =====================================================================
     SIGN UP
     ===================================================================== */
  function initSignup() {
    const f = $('#signup-form');
    const msg = $('#signup-note');
    const dBtn = $('#discord-signup-btn');
    if (dBtn) dBtn.addEventListener('click', () => signInWithDiscord(dBtn, msg));
    f.addEventListener('submit', e => {
      e.preventDefault();
      const v = k => f[k].value.trim();
      if (!v('username') || !v('discord') || !v('email') || !f.password.value) return say(msg, 'Fill in your name, Discord, email and a password.', true);
      if (!f.email.checkValidity()) return say(msg, 'That email doesn\'t look right.', true);
      if (f.password.value.length < 8) return say(msg, 'Use at least 8 characters for your password.', true);
      if (!f.rules.checked) return say(msg, 'Tick the box to agree to keep dashboard data inside the team.', true);
      busy($('button[type=submit]', f), async () => {
        say(msg, 'Creating your account…');
        const { data, error } = await sb.auth.signUp({
          email: v('email'), password: f.password.value,
          options: { emailRedirectTo: dashUrl, data: { username: v('username'), discord: v('discord').replace(/^@/, ''), roblox: v('roblox') } },
        });
        if (error) return say(msg, friendly(error), true);
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) return say(msg, 'There\'s already an account with that email. Sign in instead.', true);
        $$('.done-email').forEach(b => { b.textContent = v('email'); });
        $('#done-confirm').hidden = !!data.session;
        if (data.session) await sb.auth.signOut();
        f.hidden = true; $('#signup-done').hidden = false;
      });
    });
  }

  /* =====================================================================
     SIGN IN + DASHBOARD
     ===================================================================== */
  function initApp() {
    /* ---------- state ---------- */
    const PROFILE_COLS = 'id,username,discord,discord_id,discord_avatar,discord_synced_at,discord_sync_requested_at,discord_sync_note,roblox,role,status,created_at,approved_at';
    const RBX_COLS = 'universe_id,place_id,name,creator_name,creator_type,genre,subgenre,playing,visits,favorites,up_votes,down_votes,created,updated,growth_7d,sources,last_synced,dismissed_by,dismissed_at';
    let user = null, me = null, botStatus = null;
    let team = [], games = [], growthBy = new Map(), watch = new Set(), activity = [], emails = new Map(), rbx = [], rbxStatus = null;
    let trainingProg = [], trials = [];
    let loadedAt = 0, pendingPollTimer = null;
    const ROLES = { founder: 'Founder', co_founder: 'Co-Founder', management: 'Management', scout_lead: 'Scout Lead', scout: 'Scout', learning: 'Learning' };
    const OWNER = ['founder', 'co_founder'];
    const STAFF = [...OWNER, 'management', 'scout_lead'];
    const isOwner = () => !!me && OWNER.includes(me.role);
    const isStaff = () => !!me && STAFF.includes(me.role);
    const isScout = () => !!me && me.role !== 'learning';
    const isLearning = () => !!me && me.role === 'learning';
    const CONTACT = { none: 'Not contacted', contacted: 'Contacted', talking: 'In talks', deal: 'Deal closed', declined: 'Declined' };
    const STATUS = { pending: 'Waiting', approved: 'Approved', rejected: 'Passed' };
    const TRIAL_STATUS = { pending: 'Waiting for review', passed: 'Passed ✓', needs_work: 'Needs work' };
    const GENRES = ['Simulator', 'Tycoon', 'Obby', 'Fighting', 'Shooter', 'Horror', 'RPG', 'Roleplay', 'Tower Defense', 'Survival', 'Racing', 'Sports', 'Puzzle', 'Party', 'Incremental', 'Strategy', 'Adventure', 'Other'];

    const authView = $('#auth-view'), appView = $('#app-view');
    const forms = { login: $('#login-form'), forgot: $('#forgot-form'), reset: $('#reset-form'), pending: $('#pending-view') };
    const stopPendingPoll = () => { if (pendingPollTimer) { clearInterval(pendingPollTimer); pendingPollTimer = null; } };
    const showAuth = which => {
      if (which !== 'pending') stopPendingPoll();
      appView.hidden = true; authView.hidden = false;
      Object.entries(forms).forEach(([k, n]) => { n.hidden = k !== which; });
      const first = forms[which] && $('input', forms[which]); if (first) first.focus({ preventScroll: true });
    };
    $$('[data-auth]').forEach(b => b.addEventListener('click', () => showAuth(b.dataset.auth)));
    $('#forgot-open').addEventListener('click', () => { forms.forgot.email.value = forms.login.email.value; showAuth('forgot'); });
    $$('[data-signout]').forEach(b => b.addEventListener('click', async () => { stopPendingPoll(); await sb.auth.signOut(); me = null; showAuth('login'); }));
    const loginDiscordBtn = $('#discord-login-btn');
    if (loginDiscordBtn) loginDiscordBtn.addEventListener('click', () => signInWithDiscord(loginDiscordBtn, $('#login-note')));

    let recovering = isRecovery;
    sb.auth.onAuthStateChange(event => { if (event === 'PASSWORD_RECOVERY') { recovering = true; showAuth('reset'); } });

    const paintBotDot = (dotEl, st) => {
      if (!dotEl) return;
      const on = !!(st && st.online);
      dotEl.classList.toggle('on', on);
      dotEl.textContent = on ? 'Bot online' : 'Bot offline';
    };
    const fetchBotStatus = async () => {
      const { data, error } = await sb.rpc('discord_bot_status');
      botStatus = error ? null : data;
      return botStatus;
    };
    const linkDiscordIdentity = (btn, noteEl) => busy(btn, async () => {
      say(noteEl, 'Opening Discord to link your account…');
      if (typeof sb.auth.linkIdentity !== 'function') {
        return say(noteEl, 'Use "LINK WITH /link CODE" below to connect your Discord account.', true);
      }
      const { error } = await sb.auth.linkIdentity({ provider: 'discord', options: { redirectTo: dashUrl } });
      if (error) say(noteEl, friendly(error), true);
    });
    const showLinkCode = (btn, boxEl, noteEl) => busy(btn, async () => {
      say(noteEl, 'Generating code…');
      const { data, error } = await sb.rpc('create_discord_link_code');
      if (error) return say(noteEl, friendly(error), true);
      const cmd = `/link ${data.code}`;
      boxEl.hidden = false;
      boxEl.replaceChildren(
        el('div', { class: 'code-pill' },
          el('span', {}, cmd),
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: async e => {
            try { await navigator.clipboard.writeText(cmd); e.currentTarget.textContent = 'COPIED ✓'; } catch {}
          } }, 'COPY')),
        el('p', { class: 'hint' }, 'Run that command in the RUSHED Discord server (valid 15 min). Your role syncs right away.')
      );
      say(noteEl, 'Code ready — run it in the RUSHED Discord server.');
    });
    const triggerDiscordSync = (btn, noteEl, afterFn) => busy(btn, async () => {
      say(noteEl, 'Asking the Discord bot to check your server roles…');
      const { error } = await sb.rpc('request_discord_sync');
      if (error) return say(noteEl, friendly(error), true);
      say(noteEl, 'Sync requested — checking your roles…');
      for (let i = 0; i < 6; i++) {
        await new Promise(r => setTimeout(r, 2000));
        if (afterFn && await afterFn()) return;
      }
      say(noteEl, 'Sync queued. If the bot is online, refresh in a moment.');
    });

    forms.login.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.currentTarget, msg = $('#login-note');
      if (!f.email.value.trim() || !f.password.value) return say(msg, 'Enter your email and password.', true);
      busy($('button[type=submit]', f), async () => {
        const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
        if (error) { f.password.value = ''; return say(msg, friendly(error), true); }
        say(msg, ''); f.reset();
        await route(data.session);
      });
    });
    forms.forgot.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.currentTarget, msg = $('#forgot-note');
      if (!f.email.checkValidity() || !f.email.value) return say(msg, 'Enter the email you signed up with.', true);
      busy($('button[type=submit]', f), async () => {
        const { error } = await sb.auth.resetPasswordForEmail(f.email.value.trim(), { redirectTo: dashUrl });
        say(msg, error ? friendly(error) : 'If that email has an account, a reset link is on its way.', !!error);
      });
    });
    forms.reset.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.currentTarget, msg = $('#reset-note');
      if (f.password.value.length < 8) return say(msg, 'Use at least 8 characters.', true);
      if (f.password.value !== f.repeat.value) return say(msg, 'The two passwords don\'t match.', true);
      busy($('button[type=submit]', f), async () => {
        const { data, error } = await sb.auth.updateUser({ password: f.password.value });
        if (error) return say(msg, friendly(error), true);
        recovering = false; f.reset(); history.replaceState(null, '', location.pathname);
        const { data: s } = await sb.auth.getSession();
        await route(s.session || (data && data.session));
        toast('Password changed.');
      });
    });
    $('#pending-refresh').addEventListener('click', async () => { const { data } = await sb.auth.getSession(); route(data.session); });
    $('#pending-link-discord').addEventListener('click', e => linkDiscordIdentity(e.currentTarget, $('#pending-discord-err')));
    $('#pending-bot-code').addEventListener('click', e => showLinkCode(e.currentTarget, $('#pending-code-out'), $('#pending-discord-err')));
    $('#pending-sync-now').addEventListener('click', e => triggerDiscordSync(e.currentTarget, $('#pending-discord-err'), async () => {
      const { data: p } = await sb.from('profiles').select(PROFILE_COLS).eq('id', user.id).maybeSingle();
      if (p && p.status === 'approved') { me = p; stopPendingPoll(); await startApp(); return true; }
      if (p) paintPendingDiscord(p);
      return false;
    }));

    const route = async session => {
      if (recovering) return showAuth('reset');
      if (!session) return showAuth('login');
      user = session.user;
      let { data: prof, error } = await sb.from('profiles').select(PROFILE_COLS).eq('id', user.id).maybeSingle();
      if (error) { say($('#login-note'), friendly(error), true); return showAuth('login'); }
      // If the user's profile row is missing OR has a Discord OAuth identity not yet copied to profiles, sync it securely via RPC.
      const hasDiscordIdent = Array.isArray(user.identities) && user.identities.some(i => i.provider === 'discord');
      if (!prof || (!prof.discord_id && hasDiscordIdent)) {
        const { data: res } = await sb.rpc('sync_my_discord_identity');
        if (res && res.error) say($('#pending-discord-err'), res.error, true);
        const fresh = await sb.from('profiles').select(PROFILE_COLS).eq('id', user.id).maybeSingle();
        if (fresh.data) prof = fresh.data;
      }
      await fetchBotStatus();
      if (!prof || prof.status !== 'approved') return showPending(prof);
      stopPendingPoll();
      me = prof;
      await startApp();
    };
    const paintPendingDiscord = prof => {
      paintBotDot($('#pending-bot-dot'), botStatus);
      const linked = !!(prof && prof.discord_id);
      $('#pending-discord-title').textContent = linked ? `Discord linked · ${prof.discord || prof.discord_id}` : 'Discord role sync';
      $('#pending-link-discord').hidden = linked;
      $('#pending-bot-code').hidden = linked;
      $('#pending-sync-now').hidden = !linked;
      if (linked) {
        $('#pending-sync-note').textContent = prof.discord_sync_note || (botStatus && botStatus.online
          ? 'Checking your roles in the RUSHED Discord server…'
          : 'Your Discord is linked! Once the RUSHED Discord bot is online, your server role (Learning, Scout, etc.) will sync automatically.');
      } else {
        $('#pending-sync-note').textContent = 'Link your Discord account to automatically get your role from the RUSHED Discord server (Learning, Scout, Scout Lead, etc.).';
      }
    };
    const showPending = prof => {
      showAuth('pending');
      paintPendingDiscord(prof);
      $('#pending-email').textContent = user.email || '(Discord account)';
      const status = prof ? prof.status : 'pending';
      const blocked = status === 'rejected' || status === 'suspended';
      $('#pending-eyebrow').textContent = blocked ? (status === 'rejected' ? 'ACCESS DECLINED' : 'ACCESS PAUSED') : 'WAITING FOR VERIFICATION';
      $('#pending-title').textContent = blocked ? 'No dashboard access right now.' : (prof && prof.discord_id ? 'Syncing your Discord role…' : 'You\'re almost in.');
      $('#pending-body').hidden = blocked;
      if (blocked && !$('#blocked-msg')) $('#pending-body').after(el('p', { id: 'blocked-msg', class: 'muted', text: (prof && prof.discord_sync_note) || 'Dashboard access is paused for this account. If you have a Learning or Scout role in the RUSHED Discord, press SYNC ROLE NOW above.' }));
      else if (blocked && $('#blocked-msg')) $('#blocked-msg').textContent = (prof && prof.discord_sync_note) || 'Dashboard access is paused for this account. If you have a Learning or Scout role in the RUSHED Discord, press SYNC ROLE NOW above.';
      if (!blocked && $('#blocked-msg')) $('#blocked-msg').remove();
      // Auto-poll briefly when Discord is linked & waiting so approval opens automatically!
      stopPendingPoll();
      if (prof && prof.discord_id && status === 'pending') {
        let tries = 0;
        pendingPollTimer = setInterval(async () => {
          tries++;
          if (tries > 12 || !user) return stopPendingPoll();
          const { data: fresh } = await sb.from('profiles').select(PROFILE_COLS).eq('id', user.id).maybeSingle();
          if (!fresh) return;
          if (fresh.status === 'approved') {
            stopPendingPoll();
            me = fresh;
            await startApp();
            return;
          }
          paintPendingDiscord(fresh);
        }, 2500);
      }
    };

    (async () => {
      if (hashError) say($('#login-note'), hashError.replace(/\+/g, ' '), true);
      const { data } = await sb.auth.getSession();
      await route(data.session);
    })();

    /* ---------- helpers ---------- */
    const fmt = n => { n = Number(n) || 0; const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M' : a >= 1e3 ? (n / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K' : String(Math.round(n)); };
    const eff = g => (g.visits > 0 ? (g.ccu / g.visits) * 1000 : 0);
    const verdict = r => (r >= 5 ? 'Exceptional, a real hidden gem' : r >= 2 ? 'Strong, worth a closer look' : r >= 1 ? 'Promising' : 'Low for now');
    const stars = n => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '');
    const placeId = link => { const v = String(link || '').trim(); const m = v.match(/^\d+$/) || v.match(/roblox\.com\/(?:[a-z-]+\/)?games\/(\d+)/i); return m ? (m[1] || m[0]) : null; };
    const robloxUrl = link => { const id = placeId(link); return id ? `https://www.roblox.com/games/${id}` : null; };
    const safeUrl = (v, hosts) => {
      v = String(v || '').trim(); if (!v) return '';
      try { const u = new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v); return u.protocol === 'https:' && hosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h)) ? u.href : null; } catch { return null; }
    };
    const DISCORD_HOSTS = ['discord.gg', 'discord.com', 'discordapp.com'], X_HOSTS = ['x.com', 'twitter.com'];
    const ago = iso => {
      const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
      if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
      if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`; return new Date(iso).toLocaleDateString();
    };
    const day = iso => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const member = id => team.find(t => t.id === id);
    const nameOf = (id, fallback) => (member(id) || {}).username || fallback || 'someone';
    const byName = g => (g.legacy_by ? g.legacy_by : nameOf(g.submitted_by, 'former member'));
    const growth = g => { const r = growthBy.get(g.id); return r && r.growth != null ? Number(r.growth) : null; };
    const points = g => (growthBy.get(g.id) || {}).points || 0;
    const likeRatio = r => (r && (r.up_votes || 0) + (r.down_votes || 0) > 0 ? r.up_votes / (r.up_votes + r.down_votes) : null);
    const likeText = r => { const v = likeRatio(r); return v == null ? '—' : `${Math.round(v * 100)}%`; };
    const clamp01 = v => Math.max(0, Math.min(1, v));
    const daysSince = iso => (iso ? (Date.now() - new Date(iso)) / 86400e3 : null);
    const sinceText = d => (d == null ? '—' : d < 1 ? 'today' : d < 45 ? `${Math.round(d)}d ago` : d < 365 ? `${Math.round(d / 30)} mo ago` : `${(d / 365).toFixed(1)} yr ago`);
    // How good a takeover target a Roblox game looks (0-100), with the reasons behind it.
    const takeover = r => {
      const e = r.visits > 0 ? (r.playing / r.visits) * 1000 : null, likes = likeRatio(r), days = daysSince(r.updated);
      let score = 0; const why = [];
      if (e != null) { score += clamp01(e / 5) * 30; if (e >= 2) why.push(`High efficiency (${e.toFixed(1)})`); }
      if (likes != null) { score += clamp01((likes - 0.6) / 0.35) * 20; if (likes >= 0.85) why.push(`${Math.round(likes * 100)}% likes`); }
      if (days != null) { score += clamp01((days - 14) / 106) * 20; if (days >= 45) why.push(`No update for ${sinceText(days).replace(' ago', '')}`); }
      if (r.playing >= 50 && r.playing <= 5000) { score += 15; why.push('Acquirable size'); } else if (r.playing >= 20 && r.playing <= 15000) score += 7;
      if (r.creator_type === 'User') { score += 5; why.push('Solo developer'); } else if (r.creator_type === 'Group') score += 2;
      if (r.growth_7d > 0) { score += clamp01(r.growth_7d / 50) * 10; if (r.growth_7d >= 10) why.push(`CCU up ${Math.round(r.growth_7d)}% this week`); }
      return { score: Math.round(score), why, e, likes, days };
    };
    const growthText = v => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(v >= 100 || v <= -100 ? 0 : 1)}%`);
    const growthEl = v => el('span', { class: v == null ? '' : v >= 0 ? 'up' : 'down' }, growthText(v));
    const pill = (cls, text) => el('span', { class: `pill ${cls}` }, text);
    let toastTimer;
    const toast = (text, err = false) => {
      const t = $('#toast'); t.textContent = text; t.classList.toggle('err', err); t.hidden = false;
      clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 3200);
    };
    const run = async (promise, okText) => {
      const { error } = await promise;
      if (error) { toast(friendly(error), true); return false; }
      if (okText) toast(okText);
      await loadAll(); renderAll();
      return true;
    };
    const avatar = (name, url) => {
      const n = el('span', { class: 'avatar', 'aria-hidden': 'true' });
      if (url && /^https:\/\//.test(url)) n.append(el('img', { src: url, alt: '', loading: 'lazy' }));
      else n.textContent = (name || '?').charAt(0).toUpperCase();
      return n;
    };

    /* ---------- loading ---------- */
    // Supabase returns at most 1000 rows per request, so big tables are read page by page.
    const fetchAll = async make => {
      const out = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await make().range(from, from + 999);
        if (error) return { data: null, error };
        out.push(...data);
        if (data.length < 1000) return { data: out, error: null };
      }
    };
    async function loadAll() {
      const [p, g, s, w, a, r, st, tp, tr, bs] = await Promise.all([
        sb.from('profiles').select(PROFILE_COLS).order('created_at'),
        fetchAll(() => sb.from('games').select('*').order('created_at', { ascending: false })),
        sb.rpc('game_growth'),
        sb.from('watchlist').select('game_id'),
        sb.from('activity').select('*').order('at', { ascending: false }).limit(300),
        fetchAll(() => sb.from('roblox_games').select(RBX_COLS).gte('playing', 10).not('last_synced', 'is', null).order('universe_id')),
        sb.rpc('roblox_status'),
        sb.from('training_progress').select('*'),
        sb.from('trial_submissions').select('*').order('created_at', { ascending: false }).limit(200),
        sb.rpc('discord_bot_status'),
      ]);
      const err = [p, g, s, w, a].find(x => x.error);
      if (err) { toast(friendly(err.error), true); return; }
      team = p.data; games = g.data; activity = a.data; watch = new Set(w.data.map(x => x.game_id));
      growthBy = new Map((s.data || []).map(x => [x.game_id, x]));
      rbx = r.error ? [] : r.data; rbxStatus = st.error ? null : st.data;
      trainingProg = tp.error ? [] : tp.data;
      trials = tr.error ? [] : tr.data;
      botStatus = bs.error ? null : bs.data;
      me = member(me.id) || me;
      if (isOwner()) { const { data } = await sb.rpc('member_emails'); emails = new Map((data || []).map(x => [x.id, x.email])); }
      loadedAt = Date.now();
    }

    async function startApp() {
      authView.hidden = true; appView.hidden = false;
      await loadAll();
      if (me.status !== 'approved') return route((await sb.auth.getSession()).data.session);
      fillGenreSelects();
      renderAll();
      go();
    }
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && me && !appView.hidden && Date.now() - loadedAt > 60e3) { await loadAll(); renderAll(); }
    });
    $('#refresh-btn').addEventListener('click', async () => { await loadAll(); renderAll(); toast('Up to date.'); });

    /* ---------- navigation ---------- */
    const views = $$('.view').map(v => v.id.replace('view-', ''));
    const allowed = v => views.includes(v)
      && !(v === 'settings' && !isOwner())
      && !(v === 'activity' && !isStaff())
      && !(['submit', 'submissions', 'outreach'].includes(v) && !isScout());
    function go() {
      if (!me || appView.hidden) return;
      let v = location.hash.slice(1) || 'overview';
      if (!allowed(v)) v = 'overview';
      $$('.view').forEach(n => { n.hidden = n.id !== `view-${v}`; });
      $$('[data-view]').forEach(a => { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
      $('#main').scrollTo?.(0, 0); window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', go);

    /* ---------- render ---------- */
    function renderAll() {
      if (!me) return;
      $$('[data-owner]').forEach(n => { n.hidden = !isOwner(); });
      $$('[data-staff]').forEach(n => { n.hidden = !isStaff(); });
      $$('[data-scout]').forEach(n => { n.hidden = !isScout(); });
      $('#learning-banner').hidden = !isLearning();
      $('#ov-training-cta').hidden = !isLearning();
      $('#me-name').textContent = me.username; $('#me-role').textContent = ROLES[me.role] || me.role;
      const av = $('#me-avatar');
      if (me.discord_avatar && /^https:\/\//.test(me.discord_avatar)) av.replaceChildren(el('img', { src: me.discord_avatar, alt: '' }));
      else av.textContent = me.username.charAt(0).toUpperCase();
      $('#hello-name').textContent = me.username;
      const pendingSubs = games.filter(g => g.status === 'pending');
      const myPending = isStaff() ? pendingSubs.length : pendingSubs.filter(g => g.submitted_by === me.id).length;
      $('#badge-subs').textContent = myPending; $('#badge-subs').hidden = !myPending;
      const waiting = team.filter(t => t.status === 'pending').length;
      $('#badge-team').textContent = waiting; $('#badge-team').hidden = !(isOwner() && waiting);
      const pendingTrials = trials.filter(t => t.status === 'pending').length;
      const myDoneCourses = COURSES.filter(c => trainingProg.some(p => p.user_id === me.id && p.module_id === c.id && p.completed)).length;
      const myDrillDone = trainingProg.some(p => p.user_id === me.id && p.module_id === DRILL_ID && p.completed);
      const trainBadge = isStaff() ? pendingTrials : isLearning() ? Math.max(0, (COURSES.length - myDoneCourses) + (myDrillDone ? 0 : 1)) : 0;
      $('#badge-training').textContent = trainBadge; $('#badge-training').hidden = !trainBadge;
      renderOverview(); renderTraining(); renderGems(); renderSuggest(); renderSubs(); renderOutreach(); renderLeader(); renderTeam(); renderActivity(); renderAccount();
      if (isOwner()) renderSettings();
    }

    const approved = () => games.filter(g => g.status === 'approved');
    const openBtn = (g, cls = 'name') => el('button', { type: 'button', class: cls, onclick: () => openGame(g.id) }, g.name);
    const feedRow = a => el('li', {}, el('b', {}, nameOf(a.who)), ' ', a.text, el('time', { datetime: a.at, title: new Date(a.at).toLocaleString() }, ago(a.at)));

    function renderOverview() {
      const gems = approved();
      $('#st-gems').textContent = gems.length;
      $('#st-eff').textContent = gems.length ? (gems.reduce((t, g) => t + eff(g), 0) / gems.length).toFixed(1) : '—';
      if (isLearning()) {
        $('#st-pending-label').textContent = 'COURSES PASSED';
        const done = COURSES.filter(c => trainingProg.some(p => p.user_id === me.id && p.module_id === c.id && p.completed)).length;
        $('#st-pending').textContent = `${done}/${COURSES.length}`;
      } else {
        $('#st-pending-label').textContent = isStaff() ? 'WAITING FOR REVIEW' : 'YOUR WAITING GAMES';
        $('#st-pending').textContent = games.filter(g => g.status === 'pending' && (isStaff() || g.submitted_by === me.id)).length;
      }
      $('#st-deals').textContent = games.filter(g => g.contact_status === 'deal').length;
      const top = [...gems].sort((a, b) => eff(b) - eff(a)).slice(0, 6);
      $('#ov-top').replaceChildren(...top.map(g => el('li', {}, openBtn(g), el('small', {}, g.genre), el('span', { class: 'num' }, eff(g).toFixed(1)))));
      $('#ov-top-empty').hidden = top.length > 0;
      const grow = gems.map(g => [g, growth(g)]).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]).slice(0, 6);
      $('#ov-growth').replaceChildren(...grow.map(([g, v]) => el('li', {}, openBtn(g), el('small', {}, fmt(g.ccu) + ' CCU'), el('span', { class: 'num' }, growthEl(v)))));
      $('#ov-growth-empty').hidden = grow.length > 0;
      const watched = games.filter(g => watch.has(g.id));
      $('#ov-watch').replaceChildren(...watched.map(g => el('li', {}, openBtn(g), pill(g.status, STATUS[g.status]), starBtn(g))));
      $('#ov-watch-empty').hidden = watched.length > 0;
      const feed = activity.slice(0, 7);
      $('#ov-feed').replaceChildren(...feed.map(feedRow));
      $('#ov-feed-empty').hidden = feed.length > 0;
    }

    const starBtn = g => {
      const on = watch.has(g.id);
      return el('button', { type: 'button', class: `star${on ? ' on' : ''}`, 'aria-pressed': String(on), title: on ? 'Remove from watchlist' : 'Add to watchlist',
        'aria-label': `${on ? 'Remove' : 'Add'} ${g.name} ${on ? 'from' : 'to'} your watchlist`,
        onclick: () => run(on ? sb.from('watchlist').delete().eq('game_id', g.id).eq('user_id', me.id) : sb.from('watchlist').insert({ game_id: g.id, user_id: me.id })) }, on ? '★' : '☆');
    };
    const socials = g => {
      const links = [];
      const r = robloxUrl(g.link); if (r) links.push(el('a', { href: r, target: '_blank', rel: 'noopener noreferrer' }, 'ROBLOX ↗'));
      const d = safeUrl(g.discord_url, DISCORD_HOSTS); if (d) links.push(el('a', { href: d, target: '_blank', rel: 'noopener noreferrer' }, 'DISCORD ↗'));
      const x = safeUrl(g.x_url, X_HOSTS); if (x) links.push(el('a', { href: x, target: '_blank', rel: 'noopener noreferrer' }, 'X ↗'));
      return el('span', { class: 'socials' }, links);
    };

    function fillGenreSelects() {
      const all = [...new Set([...GENRES, ...games.map(g => g.genre)])];
      $$('.genre-select').forEach(s => { const cur = s.value; s.replaceChildren(el('option', { value: '' }, 'Pick a genre'), ...all.map(g => el('option', { value: g }, g))); s.value = cur; });
    }
    ['#f-q', '#f-genre', '#f-ccu', '#f-growth', '#f-sort', '#f-watch'].forEach(s => $(s).addEventListener('input', () => renderGems()));
    const filteredGems = () => {
      const gems = approved();
      const q = $('#f-q').value.trim().toLowerCase(), genre = $('#f-genre').value;
      const minC = Number($('#f-ccu').value) || 0, minG = $('#f-growth').value === '' ? null : Number($('#f-growth').value);
      const sort = $('#f-sort').value;
      const key = { eff, growth: g => growth(g) ?? -Infinity, ccu: g => g.ccu, visits: g => -g.visits, rating: g => (g.rating || 0) * 1e6 + eff(g), new: g => new Date(g.reviewed_at || g.created_at).getTime() }[sort] || eff;
      return gems.filter(g => (!q || `${g.name} ${byName(g)}`.toLowerCase().includes(q)) && (!genre || g.genre === genre) && g.ccu >= minC
        && (minG == null || (growth(g) ?? -Infinity) >= minG) && (!$('#f-watch').checked || watch.has(g.id)))
        .sort((a, b) => key(b) - key(a));
    };
    function renderGems() {
      const gems = approved();
      const gs = $('#f-genre'), cur = gs.value;
      const genres = [...new Set(gems.map(g => g.genre))].sort();
      gs.replaceChildren(el('option', { value: '' }, 'All genres'), ...genres.map(g => el('option', { value: g }, g)));
      gs.value = genres.includes(cur) ? cur : '';
      const list = filteredGems();
      const best = Math.max(1, ...gems.map(eff));
      $('#gems-rows').replaceChildren(...list.map(g => el('div', { class: 'tr', role: 'row' },
        el('span', { class: 'g-name', role: 'cell' }, openBtn(g, ''), el('small', { class: 'hint' }, `by ${byName(g)}${g.rating ? ' · ' + stars(g.rating) : ''}`), socials(g)),
        el('span', { role: 'cell', 'data-label': 'Genre' }, g.genre),
        el('span', { role: 'cell', 'data-label': 'CCU' }, fmt(g.ccu)),
        el('span', { role: 'cell', 'data-label': 'Visits' }, fmt(g.visits)),
        el('span', { role: 'cell', class: 'eff', 'data-label': 'Efficiency' }, eff(g).toFixed(1), el('i', { style: `--w:${Math.max(6, (eff(g) / best) * 100).toFixed(0)}%`, 'aria-hidden': 'true' })),
        el('span', { role: 'cell', 'data-label': 'Growth 7d' }, growthEl(growth(g))),
        el('span', { role: 'cell', 'data-label': 'Outreach' }, pill(g.contact_status, CONTACT[g.contact_status])),
        el('span', { role: 'cell', class: 'actions' }, starBtn(g), el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => openGame(g.id) }, 'OPEN')))));
      $('#gems-empty').textContent = gems.length ? 'No games match those filters.' : 'No approved games yet. Once a submission is approved it shows up here.';
      $('#gems-empty').hidden = list.length > 0;
    }
    $('#gems-export').addEventListener('click', () => {
      const rows = [['Name', 'Roblox', 'Genre', 'CCU', 'Visits', 'Efficiency', 'Growth 7d %', 'Rating', 'Outreach', 'Discord', 'X', 'Scout']];
      filteredGems().forEach(g => rows.push([g.name, robloxUrl(g.link) || g.link, g.genre, g.ccu, g.visits, eff(g).toFixed(2), growth(g) == null ? '' : growth(g).toFixed(1), g.rating || '', CONTACT[g.contact_status], g.discord_url || '', g.x_url || '', byName(g)]));
      const csv = rows.map(r => r.map(c => { c = String(c); if (/^[=+\-@]/.test(c)) c = "'" + c; return /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c; }).join(',')).join('\n');
      const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `rushed-gems-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.append(a); a.click(); a.remove();
    });

    /* ---------- suggestions (from the Roblox scan) ---------- */
    ['#s-q', '#s-genre', '#s-min', '#s-max', '#s-score', '#s-stale', '#s-creator', '#s-sort', '#s-hidden'].forEach(id => $(id).addEventListener('input', () => renderSuggest()));
    const onDash = new Set();
    function renderSuggest() {
      onDash.clear(); games.forEach(g => { if (g.universe_id) onDash.add(Number(g.universe_id)); const id = placeId(g.link); if (id) onDash.add('p' + id); });
      const st = rbxStatus;
      $('#rbx-status').textContent = !st ? '' : st.last_scan
        ? `Last Roblox scan ${ago(st.last_scan)} · ${Number(st.known).toLocaleString()} games known${st.waiting ? ` · ${st.waiting} requests in progress` : ''}`
        : 'The first Roblox scan runs within 5 minutes of setup.';
      $('#rbx-error').hidden = !(st && st.last_error && (!st.last_ok || new Date(st.last_ok) < new Date(Date.now() - 3600e3)));
      if (st && st.last_error) $('#rbx-error').textContent = `Roblox isn't answering right now (${st.last_error}). It retries every 5 minutes.`;
      $('#scan-now').hidden = !isStaff();
      const gs = $('#s-genre'), cur = gs.value;
      const genres = [...new Set(rbx.map(r => r.genre).filter(Boolean))].sort();
      gs.replaceChildren(el('option', { value: '' }, 'All genres'), ...genres.map(g => el('option', { value: g }, g))); gs.value = genres.includes(cur) ? cur : '';
      const q = $('#s-q').value.trim().toLowerCase(), min = Number($('#s-min').value) || 0, max = Number($('#s-max').value) || Infinity;
      const minScore = Number($('#s-score').value) || 0, stale = Number($('#s-stale').value) || 0, creator = $('#s-creator').value, showHidden = $('#s-hidden').checked;
      const sort = $('#s-sort').value;
      const list = rbx.map(r => ({ r, t: takeover(r) }))
        .filter(({ r, t }) => !onDash.has(Number(r.universe_id)) && !onDash.has('p' + r.place_id) && (showHidden ? !!r.dismissed_at : !r.dismissed_at)
          && (!q || `${r.name} ${r.creator_name || ''}`.toLowerCase().includes(q)) && (!gs.value || r.genre === gs.value)
          && r.playing >= min && r.playing <= max && t.score >= minScore && (!stale || (t.days != null && t.days >= stale))
          && (!creator || r.creator_type === creator))
        .sort((a, b) => sort === 'eff' ? (b.t.e || 0) - (a.t.e || 0) : sort === 'ccu' ? b.r.playing - a.r.playing : sort === 'growth' ? (b.r.growth_7d ?? -1e9) - (a.r.growth_7d ?? -1e9)
          : sort === 'stale' ? (b.t.days || 0) - (a.t.days || 0) : b.t.score - a.t.score);
      $('#s-count').textContent = `${list.length} game${list.length === 1 ? '' : 's'}`;
      $('#suggest').replaceChildren(...list.slice(0, 120).map(({ r, t }) => el('article', { class: 'sug' },
        el('div', { class: 'sug-top' },
          el('span', { class: `score ${t.score >= 70 ? 'hot' : t.score >= 50 ? 'warm' : ''}`, title: 'Takeover score out of 100' }, t.score),
          el('div', { class: 'sug-title' }, el('a', { href: `https://www.roblox.com/games/${r.place_id}`, target: '_blank', rel: 'noopener noreferrer' }, r.name || 'Untitled', ' ↗'),
            el('small', {}, [r.subgenre || r.genre, r.creator_name ? `by ${r.creator_name}${r.creator_type === 'Group' ? ' (group)' : ''}` : ''].filter(Boolean).join(' · ')))),
        el('div', { class: 'sug-stats' },
          el('span', {}, el('small', {}, 'CCU'), el('b', {}, fmt(r.playing))),
          el('span', {}, el('small', {}, 'Visits'), el('b', {}, fmt(r.visits))),
          el('span', {}, el('small', {}, 'Efficiency'), el('b', {}, t.e != null ? t.e.toFixed(1) : '—')),
          el('span', {}, el('small', {}, 'Likes'), el('b', {}, likeText(r))),
          el('span', {}, el('small', {}, 'Updated'), el('b', {}, sinceText(t.days))),
          el('span', {}, el('small', {}, 'Growth 7d'), growthEl(r.growth_7d == null ? null : Number(r.growth_7d)))),
        t.why.length ? el('ul', { class: 'why' }, t.why.map(w => el('li', {}, w))) : '',
        el('div', { class: 'row-btns' }, isScout()
          ? [
              el('button', { type: 'button', class: 'btn btn-red btn-sm', onclick: e => busy(e.currentTarget, () => addSuggestion(r, t)) }, isStaff() ? 'ADD TO REVIEW ↗' : 'SUBMIT ↗'),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: e => busy(e.currentTarget, () => run(sb.rpc('roblox_dismiss', { uid: r.universe_id, hide: !r.dismissed_at }), r.dismissed_at ? 'Back in suggestions.' : 'Hidden for everyone.')) }, r.dismissed_at ? 'UNHIDE' : 'HIDE'),
            ]
          : [
              el('button', { type: 'button', class: 'btn btn-discord btn-sm', onclick: () => startTrialFromSuggestion(r, t) }, 'PRACTICE IN TRIAL ↗'),
              el('span', { class: 'hint' }, 'View-only (Learning)'),
            ]))));
      $('#suggest-empty').hidden = list.length > 0;
      $('#suggest-empty').textContent = rbx.length ? 'No games match those filters.' : 'No Roblox data yet. The scan runs every 5 minutes, so check back shortly.';
    }
    const addSuggestion = (r, t) => run(sb.from('games').insert({
      name: (r.name || 'Untitled').slice(0, 120), link: String(r.place_id), universe_id: r.universe_id, genre: (r.subgenre || r.genre || 'Other').slice(0, 40),
      ccu: r.playing || 0, visits: r.visits || 0, submitted_by: me.id,
      notes: `Found by the Roblox scan (takeover score ${t.score}).${t.why.length ? ' ' + t.why.join(', ') + '.' : ''}${r.creator_name ? ` Owner: ${r.creator_name}${r.creator_type === 'Group' ? ' (group)' : ''}.` : ''}`,
    }), 'Added. It\'s in Submissions waiting for review.');
    const startTrialFromSuggestion = (r, t) => {
      const tf = $('#trial-form');
      tf.link.value = `https://www.roblox.com/games/${r.place_id}`;
      tf.name.value = (r.name || '').slice(0, 120);
      const genre = r.subgenre || r.genre || 'Other';
      if (!$$('option', tf.genre).some(o => o.value === genre)) tf.genre.append(el('option', { value: genre }, genre));
      tf.genre.value = genre;
      tf.ccu.value = r.playing ?? '';
      tf.visits.value = r.visits ?? '';
      liveTrialEff();
      setTrainTab('trials');
      location.hash = '#training';
      setTimeout(() => tf.thesis.focus(), 100);
      toast(`Loaded "${r.name}" into your Trial Dossier — write your thesis!`);
    };

    /* ---------- RUSHED Scout Academy (Courses, Practical Drill, Trials & Staff Grading) ---------- */
    const DRILL_ID = 'drill-case-studies';
    const REQUIRED_TRIALS = 3;
    const COURSES = [
      {
        id: 'eff-factor',
        tag: 'MODULE 01 · METRICS',
        duration: '~4 min · 3-Q exam',
        title: 'Acquisition Fundamentals & Efficiency Factor',
        summary: 'Why CCU alone lies, and how Efficiency Factor reveals real player retention and upside.',
        concepts: [
          'RUSHED acquires undervalued Roblox games with strong core loops and scales them with updates, live-ops, and marketing.',
          'Efficiency Factor = (Current CCU ÷ Total Visits) × 1,000. It measures how well a game holds active players relative to everyone who has ever tried it.',
          'A fresh or tightly retained game with 350 CCU and 100K visits (Efficiency 3.5) is far more valuable than a burned-out 350 CCU game with 25M visits (Efficiency 0.014).'
        ],
        benchmarks: [
          'Under 1.0 → Low / saturated (usually skip unless a huge recent turnaround)',
          '1.0 – 2.0 → Promising (worth checking retention, likes, and update age)',
          '2.0 – 5.0 → Strong takeover candidate',
          '5.0+ → Exceptional hidden gem (verify it is not a 24-hour viral spike or botted)'
        ],
        redFlags: [
          'Never judge a game from CCU alone — always check Total Visits and age.',
          'A game launched 2 days ago can show artificial 20+ Efficiency from paid ads; watch for 7-day stability.'
        ],
        quiz: [
          { q: 'A game has 600 CCU and 200,000 total visits. What is its Efficiency Factor?', opts: ['0.30', '3.00', '30.0'], ans: 1, why: '(600 ÷ 200,000) × 1,000 = 3.00, which is a strong candidate.' },
          { q: 'Which game signals stronger retention & takeover upside?', opts: ['400 CCU with 30M visits', '400 CCU with 120K visits'], ans: 1, why: '400 CCU on 120K visits = 3.33 Efficiency vs 0.013 on 30M visits.' },
          { q: 'A brand-new 24-hour-old game has 15.0 Efficiency. What should you do?', opts: ['Verify whether traffic is from temporary ads/TikTok spikes before pitching', 'Assume it is guaranteed gold and skip risk checks'], ans: 0, why: 'Brand-new ad spikes inflate Efficiency temporarily — always check durability.' }
        ]
      },
      {
        id: 'takeover-signals',
        tag: 'MODULE 02 · SIGNALS',
        duration: '~5 min · 3-Q exam',
        title: 'Takeover Signal Analysis & Red Flags',
        summary: 'Identify owners ready to sell and filter out IP traps, bots, and dead loops.',
        concepts: [
          'Ideal acquisition window: 50 to 5,000 CCU. Under 50 rarely proves scalable demand; above 10,000 is usually priced out or already backed by a major studio.',
          'Quiet / burned-out owners (30 to 180+ days since last update) whose game STILL holds strong CCU and 85%+ likes are prime targets: players love the core loop and the dev often wants an exit.',
          'Solo developers are generally faster to negotiate with than multi-owner groups with split equity.'
        ],
        benchmarks: [
          'Sweet-spot CCU: 50 – 5,000 CCU',
          'Like ratio target: 85%+ (under 70% usually signals bugs, pay-to-win anger, or clickbait)',
          'Update gap: 30 – 180+ days without updates while holding organic CCU'
        ],
        redFlags: [
          'Copyright / DMCA risk: Anime clones (One Piece, Naruto, JJK), Squid Game, Disney/Nintendo IP — automatic PASS.',
          'Botted CCU: High CCU with almost zero favorites, identical default avatars, or empty servers.',
          'One-time trend / news-cycle meme games that die within 2 weeks.'
        ],
        quiz: [
          { q: 'What is RUSHED\'s primary acquirable CCU sweet spot?', opts: ['5–20 CCU', '50–5,000 CCU', '50,000+ CCU'], ans: 1, why: '50–5,000 CCU balances proven demand with realistic acquisition pricing.' },
          { q: 'You find a 1,200 CCU game with 92% likes, but it uses copyrighted anime characters and names. What is the call?', opts: ['SCOUT — high CCU overrides copyright', 'PASS — DMCA / copyright takedown risk'], ans: 1, why: 'Copyrighted IP can be DMCA-deleted overnight, wiping out the entire acquisition.' },
          { q: 'Why does a 90-day update gap paired with steady 400 CCU and 90% likes score high?', opts: ['The core loop retains players organically and the dev may be ready to sell', 'It means Roblox forgot to delete the game'], ans: 0, why: 'Durable organic demand without updates proves product-market fit and owner fatigue.' }
        ]
      },
      {
        id: 'valuation-monetization',
        tag: 'MODULE 03 · ECONOMICS',
        duration: '~4 min · 3-Q exam',
        title: 'Valuation, Retention & Monetization Upside',
        summary: 'Spot under-monetized gems where RUSHED can multiply revenue after acquisition.',
        concepts: [
          'The best acquisitions aren\'t already milked dry — they have strong gameplay and weak monetization (e.g., only 2 cheap gamepasses, no starter pack, no battle pass, no rebirth/VIP loop).',
          'Avg playtime (15+ min) and Day-1 retention (15–25%+) directly drive Roblox algorithm push and Premium Payouts.',
          'Always distinguish between total Robux gross revenue and real DevEx net value after Roblox\'s 30% marketplace fee.'
        ],
        benchmarks: [
          'Under-monetized gem: Strong CCU + 88%+ likes + very few passes/dev products = huge upside for RUSHED.',
          'Strong session length: 12–25+ minutes average playtime.',
          'Genre fit: Simulators, Tycoons, Incremental, Tower Defense, Survival, and RPG loops scale best with live-ops.'
        ],
        redFlags: [
          'Over-monetized cash-grabs: 50%+ dislikes, aggressive pop-ups every 30 seconds — little upside left.',
          'Purely social hangout places with zero progression loop or natural spend sinks.'
        ],
        quiz: [
          { q: 'Which game offers higher post-acquisition revenue upside for RUSHED?', opts: ['800 CCU, 91% likes, only 2 basic gamepasses', '800 CCU, 62% likes, already packed with 25 aggressive pay-to-win passes'], ans: 0, why: 'An under-monetized, loved game can be ethically scaled with live-ops and starter packs.' },
          { q: 'Why do high playtime and Day-1 retention matter so much on Roblox?', opts: ['They drive organic Home/Discovery algorithm recommendations and revenue', 'They only affect the game thumbnail'], ans: 0, why: 'Roblox\'s recommendation engine heavily weights session length and repeat play.' },
          { q: 'When estimating developer earnings, what should you remember about Roblox fees?', opts: ['Roblox takes a 30% marketplace cut before DevEx conversion', 'Developers keep 100% of every Robux spent'], ans: 0, why: 'Gross Robux is always higher than net take-home after Roblox\'s 30% cut.' }
        ]
      },
      {
        id: 'dev-osint',
        tag: 'MODULE 04 · OSINT',
        duration: '~4 min · 3-Q exam',
        title: 'Finding Developers & Contact Verification',
        summary: 'Locate real decision-makers fast using Roblox profiles, groups, and RUSHED bot tools.',
        concepts: [
          'Finding a great game is only half the job — if we cannot reach the true owner, we cannot close a deal.',
          'Use the RUSHED Discord bot commands (`/game`, `/group`, `/groupgames`, `/socials`) to pull creator details, owned groups, and bio links in seconds.',
          'Always verify who actually holds ownership (the User creator or the Rank-255 Group Holder), not a community moderator or scripter.'
        ],
        benchmarks: [
          'Check order: 1) Game description & linked social icons → 2) Group description & shout → 3) Group owner profile bio → 4) Discord server owner / X handle.',
          'Document every verified contact channel cleanly in your submission or trial dossier.'
        ],
        redFlags: [
          'Do not DM random Discord mods thinking they own the game — verify ownership first.',
          'Never harass developers across 4 platforms if they don\'t reply immediately.'
        ],
        quiz: [
          { q: 'A game is owned by a Roblox Group. Who is the real decision-maker to locate?', opts: ['Any Discord moderator in their server', 'The Rank-255 Group Owner / Studio Founder'], ans: 1, why: 'Only the actual owner (or confirmed partner with ownership rights) can sell the game.' },
          { q: 'Which RUSHED Discord bot command quickly pulls a Roblox user\'s bio links and owned groups?', opts: ['/socials', '/untrack'], ans: 0, why: '/socials resolves a username, profile URL, or game URL to surface public social links & owned groups.' },
          { q: 'What should you record when submitting a game or trial dossier?', opts: ['Exact verified Discord invite / X handle / owner username (or note what you checked)', 'Leave socials blank without checking'], ans: 0, why: 'Clean contact intel saves the outreach team hours.' }
        ]
      },
      {
        id: 'outreach-protocol',
        tag: 'MODULE 05 · OUTREACH',
        duration: '~4 min · 3-Q exam',
        title: 'Outreach Protocol & Deal Etiquette',
        summary: 'Represent RUSHED professionally from first message through deal handoff.',
        concepts: [
          'Once you earn the Scout role, ALWAYS search **Approved Gems** and **Dev Outreach** before contacting a creator so two scouts never double-message the same developer.',
          'Your opener must be brief, genuine, and specific to their game — mention something real you liked, state that you scout for RUSHED, and ask if they\'re open to a quick chat about an acquisition or partnership.',
          'Never quote dollar/Robux purchase prices without Management/Owner sign-off — your job is to open a warm conversation and hand serious interest to Staff/Owners.'
        ],
        benchmarks: [
          'Opener length: 2–4 concise sentences (no giant copy-paste walls of text).',
          'Pipeline hygiene: Update status immediately (`Contacted` → `In Talks` → `Deal Closed` / `Declined`).'
        ],
        redFlags: [
          'Never share internal RUSHED takeover scores, dashboard screenshots, or other deals with outside developers.',
          'Never pressure, lowball, or argue with a creator who says no — always end politely so the door stays open.'
        ],
        quiz: [
          { q: 'Before sending a first message to a developer as a Scout, what must you check?', opts: ['Check Approved Gems & Dev Outreach to ensure nobody else contacted them', 'Send the same message from 2 accounts'], ans: 0, why: 'Double-messaging looks unprofessional and hurts RUSHED\'s credibility.' },
          { q: 'A developer replies asking "How much will RUSHED pay?" What should a Scout do?', opts: ['Make up a big offer on the spot', 'Loop in Management/Owners to handle valuation and official offers'], ans: 1, why: 'Only Owners/Management authorize purchase offers and terms.' },
          { q: 'If a developer politely declines to sell, how should you respond?', opts: ['Thank them respectfully and mark Outreach as Declined', 'Spam follow-ups until they block you'], ans: 0, why: 'Developers often come back months later if you leave a great impression.' }
        ]
      },
      {
        id: 'opsec-standards',
        tag: 'MODULE 06 · STANDARDS',
        duration: '~3 min · 3-Q exam',
        title: 'Confidentiality, Data Accuracy & Promotion',
        summary: 'How we protect RUSHED\'s edge and maintain high scouting standards.',
        concepts: [
          'Everything inside the RUSHED dashboard — leads, takeover scores, outreach status, and team activity — is strictly confidential to the RUSHED team.',
          'Leaking targets to outside buyers or competitors results in immediate removal from the server and automatic dashboard suspension.',
          'Data integrity matters: always submit real Roblox links (not estimates or duplicates) so automated hourly CCU/visit tracking works properly.'
        ],
        benchmarks: [
          'Graduation requirements: 6/6 Core Courses (100% each) + Practical Case-Study Drill (4/4) + 3 Passed Trial Dossiers.',
          'Active Scouts earn leaderboard points: +1 per submission, +3 per approved gem, +review stars, and +5 per closed deal.'
        ],
        redFlags: [
          'Screenshotting or forwarding Hidden Gems / Auto-Finder lists to friends outside RUSHED.',
          'Submitting spam or unresearched low-effort games just to farm points.'
        ],
        quiz: [
          { q: 'Is it allowed to share dashboard game leads with a developer friend outside RUSHED?', opts: ['No — all dashboard leads and data are strictly internal', 'Yes, if it is only one game'], ans: 0, why: 'Leaking leads destroys our acquisition edge and violates team trust.' },
          { q: 'What happens automatically if a member loses their RUSHED Discord role or leaves the server?', opts: ['The bot automatically pauses their dashboard access', 'Nothing changes'], ans: 0, why: 'Our Discord bot syncs server roles in real time to protect team data.' },
          { q: 'What are the 3 gates to qualify for the Scout role from Learning?', opts: ['6/6 Courses + 4/4 Case-Study Drill + 3 Passed Trial Dossiers', 'Just signing in once'], ans: 0, why: 'Every Scout proves they understand metrics, red flags, and real scouting before touching the live board.' }
        ]
      }
    ];

    const DRILL_CASES = [
      {
        id: 'c1',
        name: 'Ore Forge Incremental',
        genre: 'Incremental · Solo Developer',
        stats: '640 CCU · 190K Visits · Efficiency 3.37 · 91% Likes · Last updated 74 days ago',
        notes: 'Original voxel art & crafting loop. Only 2 gamepasses (2x Speed, VIP). Owner\'s profile lists a public Discord server with 1.8K members and says "busy with college".',
        answer: 'scout',
        why: 'TEXTBOOK SCOUT: Sweet-spot 640 CCU, strong 3.37 Efficiency, 91% likes, 74-day update gap with organic retention, solo dev with reachable Discord, original IP, and massive monetization upside.'
      },
      {
        id: 'c2',
        name: 'Jujutsu Piece Battlegrounds',
        genre: 'Fighting · Group (42K members)',
        stats: '1,950 CCU · 480K Visits · Efficiency 4.06 · 89% Likes · Updated 3 days ago',
        notes: 'Fast-growing anime arena brawler using copyrighted Jujutsu Kaisen & One Piece character names, models, and abilities.',
        answer: 'pass',
        why: 'AUTOMATIC PASS: Even though CCU and Efficiency look tempting, heavy copyrighted anime IP creates severe DMCA takedown risk that can delete the entire game overnight.'
      },
      {
        id: 'c3',
        name: 'Mega Pet Clicker Classic',
        genre: 'Simulator · Large Studio Group',
        stats: '380 CCU · 48M Visits · Efficiency 0.008 · 64% Likes · Updated 18 days ago',
        notes: '2021 simulator already packed with 22 expensive pay-to-win gamepasses, aggressive pop-up bundles, and declining 7-day CCU (-28%).',
        answer: 'pass',
        why: 'CLEAR PASS: Tiny 0.008 Efficiency on 48M visits shows a burned-out legacy game, 64% likes signals player frustration, monetization is already maxed out, and CCU is shrinking.'
      },
      {
        id: 'c4',
        name: 'Trench Line Defense',
        genre: 'Tower Defense · Solo Developer',
        stats: '290 CCU · 115K Visits · Efficiency 2.52 · 88% Likes · Last updated 52 days ago',
        notes: 'Original WW-inspired stylized TD game with 18-min average playtime, +14% 7-day organic CCU growth, basic shop with no battle pass or starter pack. Dev X handle is linked in bio.',
        answer: 'scout',
        why: 'STRONG SCOUT: 290 CCU in our sweet spot, 2.52 Efficiency, 88% likes, growing CCU despite no update in 52 days, original IP, clear monetization room, and reachable solo dev.'
      }
    ];

    let activeTrainTab = 'roadmap';
    let openCourseId = null;
    let staffTrialFilter = 'pending';
    let lastDrillResults = null;

    const setTrainTab = tab => {
      if (tab === 'staff' && !isStaff()) tab = 'roadmap';
      activeTrainTab = tab;
      $$('#train-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.trainTab === tab)));
      $$('.train-panel').forEach(p => { p.hidden = p.id !== `train-panel-${tab}`; });
    };
    $$('#train-tabs button').forEach(b => b.addEventListener('click', () => { setTrainTab(b.dataset.trainTab); renderTraining(); }));
    $$('#staff-trial-chips button').forEach(b => b.addEventListener('click', () => {
      staffTrialFilter = b.dataset.tf;
      $$('#staff-trial-chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      renderTraining();
    }));

    const tf = $('#trial-form');
    const liveTrialEff = () => {
      const c = Number(tf.ccu.value), v = Number(tf.visits.value);
      $('#trial-eff').textContent = v > 0 ? `Efficiency factor: ${((c / v) * 1000).toFixed(2)} · ${verdict((c / v) * 1000)}` : 'Efficiency factor: —';
    };
    tf.ccu.addEventListener('input', liveTrialEff); tf.visits.addEventListener('input', liveTrialEff);
    let trialLookupFor = null;
    tf.link.addEventListener('input', () => {
      const id = placeId(tf.link.value), note = $('#trial-lookup-note');
      if (!id || id === trialLookupFor) return;
      trialLookupFor = id;
      say(note, 'Looking it up on Roblox…');
      (async () => {
        for (let i = 0; i < 10 && trialLookupFor === id; i++) {
          const { data, error } = await sb.rpc('roblox_lookup', { place: Number(id) });
          if (trialLookupFor !== id) return;
          if (error) return say(note, 'Fill the numbers in by hand.', true);
          if (data && data.last_synced) {
            if (!tf.name.value) tf.name.value = data.name || '';
            const genre = data.subgenre || data.genre;
            if (genre) { if (!$$('option', tf.genre).some(o => o.value === genre)) tf.genre.append(el('option', { value: genre }, genre)); if (!tf.genre.value) tf.genre.value = genre; }
            tf.ccu.value = data.playing ?? ''; tf.visits.value = data.visits ?? '';
            liveTrialEff();
            return say(note, `Filled in from Roblox ✓ ${likeText(data)} likes, updated ${sinceText(daysSince(data.updated))}.`);
          }
          await new Promise(res => setTimeout(res, 1500));
        }
        if (trialLookupFor === id) say(note, 'Roblox is slow to answer. Fill the numbers in by hand.', true);
      })();
    });
    tf.addEventListener('submit', e => {
      e.preventDefault();
      const msg = $('#trial-note');
      const v = k => tf[k].value.trim();
      const id = placeId(v('link'));
      if (!id) return say(msg, 'Paste a valid Roblox game link or Place ID.', true);
      if (!v('name') || !v('genre')) return say(msg, 'Fill in the game name and genre.', true);
      if (v('ccu') === '' || v('visits') === '' || Number(v('ccu')) < 0 || Number(v('visits')) < 0) return say(msg, 'Enter current CCU and total visits.', true);
      if (v('thesis').length < 20) return say(msg, 'Write a proper Acquisition Thesis (at least 20 characters).', true);
      if (!v('socials')) return say(msg, 'Fill in Developer & Socials found (or note what you checked).', true);
      if (v('risks').length < 10) return say(msg, 'Fill in Risks & Red Flags checked (at least 10 characters).', true);
      const formattedDossier = `ACQUISITION THESIS:\n${v('thesis')}\n\nDEVELOPER & SOCIALS:\n${v('socials')}\n\nRISKS & RED FLAGS:\n${v('risks')}`.slice(0, 2000);
      busy($('button[type=submit]', tf), async () => {
        const ok = await run(sb.from('trial_submissions').insert({
          user_id: me.id, link: id, name: v('name').slice(0, 120), genre: v('genre'),
          ccu: Math.round(Number(v('ccu'))), visits: Math.round(Number(v('visits'))), pitch: formattedDossier,
        }), 'Trial dossier submitted for Staff review!');
        if (ok) { tf.reset(); trialLookupFor = null; say($('#trial-lookup-note'), ''); liveTrialEff(); say(msg, 'Submitted! Staff will grade your dossier soon.'); }
      });
    });

    const promoteTrialToLive = t => {
      const dupe = games.find(g => placeId(g.link) === placeId(t.link));
      if (dupe) return toast(`"${dupe.name}" is already on the live dashboard.`, true);
      return run(sb.from('games').insert({
        name: t.name.slice(0, 120), link: placeId(t.link) || t.link, genre: t.genre,
        ccu: t.ccu, visits: t.visits, submitted_by: me.id,
        notes: `Promoted from ${nameOf(t.user_id)}'s Scouting Trial:\n\n${t.pitch}`.slice(0, 2000),
      }), `Promoted "${t.name}" to the live Review Queue!`);
    };

    function renderTraining() {
      setTrainTab(activeTrainTab);
      const myProg = new Map(trainingProg.filter(p => p.user_id === me.id).map(p => [p.module_id, p]));
      const doneCourses = COURSES.filter(c => myProg.get(c.id)?.completed).length;
      const drillDone = !!myProg.get(DRILL_ID)?.completed;
      const myTrials = trials.filter(t => t.user_id === me.id);
      const passedTrials = myTrials.filter(t => t.status === 'passed').length;
      const certified = doneCourses >= COURSES.length && drillDone && passedTrials >= REQUIRED_TRIALS;
      const totalPoints = COURSES.length + 1 + REQUIRED_TRIALS;
      const earnedPoints = doneCourses + (drillDone ? 1 : 0) + Math.min(REQUIRED_TRIALS, passedTrials);
      const pct = Math.round((earnedPoints / totalPoints) * 100);

      $('#train-summary-pill').className = `pill ${certified ? 'approved' : 'learning'}`;
      $('#train-summary-pill').textContent = certified ? 'CERTIFIED · READY FOR SCOUT ✓' : `${pct}% Certified`;
      $('#train-prog-bar').style.setProperty('--w', `${pct}%`);
      $('#train-prog-text').textContent = certified
        ? 'All 3 gates cleared! Let Staff know in Discord to receive your Scout role.'
        : `${pct}% complete · ${doneCourses}/${COURSES.length} courses · Drill ${drillDone ? 'passed' : 'pending'} · ${passedTrials}/${REQUIRED_TRIALS} trials passed`;

      // Gate cards on Roadmap tab
      const gateCard = (num, title, desc, done, stat, btnLabel, targetTab) => el('article', { class: `gate${done ? ' done' : ''}` },
        el('div', { class: 'sub-top' }, el('span', { class: 'eyebrow' }, `GATE 0${num}`), pill(done ? 'approved' : 'learning', stat)),
        el('h3', {}, title),
        el('p', {}, desc),
        el('div', { class: 'row-btns' }, el('button', { type: 'button', class: `btn btn-sm ${done ? 'btn-ghost' : 'btn-discord'}`, onclick: () => { setTrainTab(targetTab); renderTraining(); } }, btnLabel)));
      $('#train-gates').replaceChildren(
        gateCard(1, 'Core Curriculum', 'Study all 6 RUSHED acquisition modules and score 100% on every certification exam.', doneCourses >= COURSES.length, `${doneCourses}/${COURSES.length} passed`, doneCourses >= COURSES.length ? 'REVIEW COURSES' : 'OPEN COURSES ↗', 'courses'),
        gateCard(2, 'Case-Study Practical Drill', 'Evaluate 4 realistic Roblox game dossiers and make the right Scout or Pass call.', drillDone, drillDone ? '4/4 Passed ✓' : 'Not passed', drillDone ? 'REVIEW DRILL' : 'TAKE DRILL ↗', 'drill'),
        gateCard(3, 'Live Scouting Trials', `Submit ${REQUIRED_TRIALS} real high-potential Roblox game dossiers and get them passed by Staff.`, passedTrials >= REQUIRED_TRIALS, `${passedTrials}/${REQUIRED_TRIALS} passed`, 'OPEN TRIALS ↗', 'trials')
      );

      // Courses tab: Focused Reader + 6-module grid
      const reader = $('#course-reader');
      const activeCourse = COURSES.find(c => c.id === openCourseId);
      if (activeCourse) {
        const saved = myProg.get(activeCourse.id);
        const done = !!(saved && saved.completed);
        const qForm = el('form', { class: 'quiz', novalidate: true });
        const qNote = el('p', { class: 'note', role: 'status' });
        const qHints = [];
        activeCourse.quiz.forEach((item, qi) => {
          const hintEl = el('p', { class: 'note small', hidden: true });
          qHints.push(hintEl);
          qForm.append(el('div', { class: 'quiz-q' },
            el('b', {}, `Question ${qi + 1}. ${item.q}`),
            ...item.opts.map((opt, oi) => el('label', { class: 'quiz-opt' },
              el('input', { type: 'radio', name: `q${qi}`, value: String(oi), required: true }), opt)),
            hintEl));
        });
        qForm.append(el('div', { class: 'row-btns' },
          el('button', { type: 'submit', class: 'btn btn-ok' }, done ? 'RETAKE CERTIFICATION EXAM ✓' : 'SUBMIT EXAM (100% REQUIRED) ✓'),
          el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { openCourseId = null; renderTraining(); } }, 'CLOSE MODULE')), qNote);
        qForm.addEventListener('submit', e => {
          e.preventDefault();
          let score = 0;
          for (let qi = 0; qi < activeCourse.quiz.length; qi++) {
            const pick = $(`input[name="q${qi}"]:checked`, qForm);
            if (!pick) return say(qNote, 'Answer every question before submitting.', true);
            const right = Number(pick.value) === activeCourse.quiz[qi].ans;
            if (right) score++;
            qHints[qi].hidden = false;
            say(qHints[qi], `${right ? '✓ Correct: ' : '✗ Incorrect: '}${activeCourse.quiz[qi].why}`, !right);
          }
          if (score < activeCourse.quiz.length) return say(qNote, `Score: ${score}/${activeCourse.quiz.length}. You need 100% to pass — review the notes and try again.`, true);
          busy($('button[type=submit]', qForm), async () => {
            const ok = await run(sb.from('training_progress').upsert({
              user_id: me.id, module_id: activeCourse.id, completed: true, quiz_score: score, quiz_total: activeCourse.quiz.length,
              completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
            }, { onConflict: 'user_id,module_id' }), `Passed "${activeCourse.title}" (100%)!`);
            if (ok) { openCourseId = null; renderTraining(); }
          });
        });
        reader.hidden = false;
        reader.replaceChildren(el('div', { class: 'reader' },
          el('div', { class: 'view-head' },
            el('div', {}, el('span', { class: 'eyebrow' }, `${activeCourse.tag} · ${activeCourse.duration}`), el('h2', {}, activeCourse.title), el('p', { class: 'muted' }, activeCourse.summary)),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { openCourseId = null; renderTraining(); } }, '✕ CLOSE')),
          el('div', { class: 'reader-grid' },
            el('div', { class: 'reader-box' }, el('h4', {}, 'Core Concepts'), el('ul', {}, activeCourse.concepts.map(x => el('li', {}, x)))),
            el('div', { class: 'reader-box' }, el('h4', {}, 'Benchmarks & Rules'), el('ul', {}, activeCourse.benchmarks.map(x => el('li', {}, x))))),
          el('div', { class: 'reader-box' }, el('h4', {}, 'Red Flags & Mistakes to Avoid'), el('ul', {}, activeCourse.redFlags.map(x => el('li', {}, x)))),
          el('h3', { style: 'margin:0' }, 'Certification Exam'),
          qForm));
      } else {
        reader.hidden = true;
        reader.replaceChildren();
      }

      $('#course-list').replaceChildren(...COURSES.map(c => {
        const saved = myProg.get(c.id);
        const done = !!(saved && saved.completed);
        return el('article', { class: `course${done ? ' done' : ''}` },
          el('div', { class: 'sub-top' },
            el('span', { class: 'eyebrow' }, c.tag),
            pill(done ? 'approved' : 'learning', done ? `Passed ${saved.quiz_score}/${saved.quiz_total} ✓` : c.duration)),
          el('h3', {}, c.title),
          el('p', {}, c.summary),
          el('div', { class: 'row-btns' },
            el('button', { type: 'button', class: `btn btn-sm ${done ? 'btn-ghost' : 'btn-discord'}`, onclick: () => { openCourseId = c.id; renderTraining(); reader.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); } }, done ? 'REVIEW MODULE' : 'OPEN MODULE & EXAM ↗')));
      }));

      // Practical Drill tab ("Scout or Pass?")
      $('#drill-status-pill').className = `pill ${drillDone ? 'approved' : 'learning'}`;
      $('#drill-status-pill').textContent = drillDone ? 'Passed 4/4 ✓' : 'Not passed yet';
      const df = $('#drill-form');
      if (!df.dataset.built || lastDrillResults) {
        df.dataset.built = '1';
        df.replaceChildren(
          ...DRILL_CASES.map((dc, i) => {
            const res = lastDrillResults && lastDrillResults[dc.id];
            return el('article', { class: `drill-card${res ? (res.ok ? ' right' : ' wrong') : ''}` },
              el('div', { class: 'sub-top' }, el('span', { class: 'eyebrow' }, `CASE STUDY 0${i + 1}`), el('span', { class: 'hint' }, dc.genre)),
              el('h3', { style: 'margin:0' }, dc.name),
              el('p', { style: 'margin:0;font-weight:600' }, dc.stats),
              el('p', { class: 'muted', style: 'margin:0' }, dc.notes),
              el('div', { class: 'drill-choices' },
                el('label', {}, el('input', { type: 'radio', name: dc.id, value: 'scout', checked: res ? res.pick === 'scout' : false }), 'SCOUT — Submit for acquisition'),
                el('label', {}, el('input', { type: 'radio', name: dc.id, value: 'pass', checked: res ? res.pick === 'pass' : false }), 'PASS — Reject / skip')),
              res ? el('p', { class: `note${res.ok ? '' : ' err'}` }, `${res.ok ? '✓ Correct — ' : '✗ Wrong call — '}${dc.why}`) : '');
          }),
          el('div', { class: 'row-btns' }, el('button', { type: 'submit', class: 'btn btn-ok' }, drillDone ? 'RETAKE PRACTICAL DRILL ✓' : 'GRADE MY DECISIONS (4/4 REQUIRED) ✓'))
        );
      }
      if (!df.dataset.bound) {
        df.dataset.bound = '1';
        df.addEventListener('submit', e => {
          e.preventDefault();
          const note = $('#drill-note');
          const results = {};
          let score = 0;
          for (const dc of DRILL_CASES) {
            const pickEl = $(`input[name="${dc.id}"]:checked`, df);
            if (!pickEl) return say(note, 'Make a Scout or Pass decision on all 4 case studies first.', true);
            const ok = pickEl.value === dc.answer;
            if (ok) score++;
            results[dc.id] = { pick: pickEl.value, ok };
          }
          lastDrillResults = results;
          renderTraining();
          if (score < DRILL_CASES.length) {
            return say(note, `You scored ${score}/${DRILL_CASES.length}. Read the Senior Scout feedback on each case and retake until you hit 4/4.`, true);
          }
          busy($('button[type=submit]', df), async () => {
            const ok = await run(sb.from('training_progress').upsert({
              user_id: me.id, module_id: DRILL_ID, completed: true, quiz_score: score, quiz_total: DRILL_CASES.length,
              completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
            }, { onConflict: 'user_id,module_id' }), 'Case-Study Practical Drill passed (4/4)!');
            if (ok) say(note, 'Passed 4/4! Gate 2 is now cleared.');
          });
        });
      }

      // Trials tab: My submitted dossiers
      $('#my-trials-count').textContent = `${passedTrials}/${REQUIRED_TRIALS} passed · ${myTrials.length} total`;
      $('#my-trials').replaceChildren(...myTrials.map(t => el('article', { class: `sub ${t.status === 'passed' ? 'approved' : t.status === 'needs_work' ? 'rejected' : 'pending'}` },
        el('div', { class: 'sub-top' }, pill(t.status, TRIAL_STATUS[t.status] || t.status), el('span', {}, ago(t.created_at))),
        el('h3', {}, el('a', { href: robloxUrl(t.link) || '#', target: '_blank', rel: 'noopener noreferrer' }, t.name, ' ↗')),
        el('p', {}, `${t.genre} · ${fmt(t.ccu)} CCU · ${fmt(t.visits)} visits · eff ${eff(t).toFixed(2)}`),
        el('p', { class: 'dossier-text' }, t.pitch),
        t.feedback ? el('p', { class: 'notes' }, `Staff feedback (${nameOf(t.reviewed_by)}): ${t.feedback}`) : '')));
      $('#my-trials-empty').hidden = myTrials.length > 0;

      // Staff Grading & Trainee Certification Roster tab
      if (isStaff()) {
        const learners = team.filter(m => m.role === 'learning' && m.status === 'approved');
        $('#staff-trainees-empty').hidden = learners.length > 0;
        $('#staff-trainees').replaceChildren(...learners.map(m => {
          const cDone = COURSES.filter(c => trainingProg.some(p => p.user_id === m.id && p.module_id === c.id && p.completed)).length;
          const dDone = trainingProg.some(p => p.user_id === m.id && p.module_id === DRILL_ID && p.completed);
          const tPass = trials.filter(t => t.user_id === m.id && t.status === 'passed').length;
          const ready = cDone >= COURSES.length && dDone && tPass >= REQUIRED_TRIALS;
          return el('div', { class: 'tr', role: 'row' },
            el('span', { role: 'cell', class: 'person' }, avatar(m.username, m.discord_avatar), el('b', {}, m.username)),
            el('span', { role: 'cell', 'data-label': 'Discord' }, m.discord ? `${m.discord}${m.discord_id ? ' ✓' : ''}` : '—'),
            el('span', { role: 'cell', 'data-label': 'Courses' }, `${cDone} / ${COURSES.length}`),
            el('span', { role: 'cell', 'data-label': 'Drill' }, pill(dDone ? 'approved' : 'pending', dDone ? '4/4 ✓' : 'Pending')),
            el('span', { role: 'cell', 'data-label': 'Trials' }, `${tPass} / ${REQUIRED_TRIALS}`),
            el('span', { role: 'cell', 'data-label': 'Readiness' }, pill(ready ? 'approved' : 'learning', ready ? 'READY FOR SCOUT ✓' : 'In training')));
        }));

        const shownTrials = trials.filter(t => staffTrialFilter === 'all' || t.status === staffTrialFilter);
        $('#staff-trials').replaceChildren(...shownTrials.map(t => {
          const fb = el('textarea', { rows: 2, maxlength: 800, placeholder: 'Grading feedback for trainee (mention thesis strength, socials, or red flags)' }, t.feedback || '');
          const grade = status => run(sb.from('trial_submissions').update({ status, feedback: fb.value.trim() || null }).eq('id', t.id), status === 'passed' ? 'Trial marked Passed ✓' : 'Requested revision from trainee.');
          return el('article', { class: `sub ${t.status === 'passed' ? 'approved' : t.status === 'needs_work' ? 'rejected' : 'pending'}` },
            el('div', { class: 'sub-top' }, pill(t.status, TRIAL_STATUS[t.status] || t.status), el('span', {}, `by ${nameOf(t.user_id)} · ${ago(t.created_at)}`)),
            el('h3', {}, el('a', { href: robloxUrl(t.link) || '#', target: '_blank', rel: 'noopener noreferrer' }, t.name, ' ↗')),
            el('p', {}, `${t.genre} · ${fmt(t.ccu)} CCU · ${fmt(t.visits)} visits · eff ${eff(t).toFixed(2)}`),
            el('p', { class: 'dossier-text' }, t.pitch),
            fb,
            el('div', { class: 'row-btns' },
              el('button', { type: 'button', class: 'btn btn-ok btn-sm', onclick: () => grade('passed') }, 'PASS TRIAL ✓'),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => grade('needs_work') }, 'REQUEST REVISION'),
              el('button', { type: 'button', class: 'btn btn-red btn-sm', onclick: e => busy(e.currentTarget, () => promoteTrialToLive(t)) }, 'PROMOTE TO LIVE ↗')));
        }));
        $('#staff-trials-empty').hidden = shownTrials.length > 0;
      }
    }
    $('#scan-now').addEventListener('click', e => busy(e.currentTarget, async () => {
      const { error } = await sb.rpc('roblox_tick', { force_scan: true });
      if (error) return toast(friendly(error), true);
      toast('Scanning Roblox… new games appear over the next minute.');
      for (let i = 0; i < 4; i++) { await new Promise(res => setTimeout(res, 8000)); await sb.rpc('roblox_tick'); }
      await loadAll(); renderAll();
    }));

    /* ---------- submit ---------- */
    const sf = $('#submit-form');
    const liveEff = () => { const c = Number(sf.ccu.value), v = Number(sf.visits.value); $('#submit-eff').textContent = v > 0 ? `Efficiency factor: ${((c / v) * 1000).toFixed(2)} · ${verdict((c / v) * 1000)}` : 'Efficiency factor: —'; };
    sf.ccu.addEventListener('input', liveEff); sf.visits.addEventListener('input', liveEff);
    let lookupFor = null;
    const addGenre = g => { if (g && !$$('option', sf.genre).some(o => o.value === g)) sf.genre.append(el('option', { value: g }, g)); };
    sf.link.addEventListener('input', () => {
      const id = placeId(sf.link.value), note = $('#lookup-note');
      if (!id || id === lookupFor) return;
      lookupFor = id; sf.universe_id.value = '';
      say(note, 'Looking it up on Roblox…');
      (async () => {
        for (let i = 0; i < 12 && lookupFor === id; i++) {
          const { data, error } = await sb.rpc('roblox_lookup', { place: Number(id) });
          if (lookupFor !== id) return;
          if (error) return say(note, 'Couldn\'t look that up. Fill the numbers in by hand.', true);
          if (data && data.last_synced) {
            if (!sf.name.value) sf.name.value = data.name || '';
            const genre = data.subgenre || data.genre; addGenre(genre); if (genre && !sf.genre.value) sf.genre.value = genre;
            sf.ccu.value = data.playing ?? ''; sf.visits.value = data.visits ?? ''; sf.universe_id.value = data.universe_id;
            liveEff();
            return say(note, `Filled in from Roblox ✓ ${data.creator_name ? `Made by ${data.creator_name}${data.creator_type === 'Group' ? ' (group)' : ''}, ` : ''}${likeText(data)} likes, last updated ${sinceText(daysSince(data.updated))}.`);
          }
          await new Promise(res => setTimeout(res, 1500));
        }
        if (lookupFor === id) say(note, 'Roblox is slow to answer. Fill the numbers in by hand, or try again in a minute.', true);
      })();
    });
    const readGameForm = (f, msg) => {
      const v = k => (f[k] ? f[k].value.trim() : '');
      const id = placeId(v('link'));
      if (!id) { say(msg, 'Paste a Roblox game link (roblox.com/games/…) or the place ID.', true); return null; }
      if (!v('name')) { say(msg, 'Add the game\'s name.', true); return null; }
      if (!v('genre')) { say(msg, 'Pick a genre.', true); return null; }
      if (v('ccu') === '' || v('visits') === '' || Number(v('ccu')) < 0 || Number(v('visits')) < 0) { say(msg, 'Add the current CCU and total visits.', true); return null; }
      const d = safeUrl(v('discord_url'), DISCORD_HOSTS), x = safeUrl(v('x_url'), X_HOSTS);
      if (d === null) { say(msg, 'The Discord link should be a discord.gg or discord.com link.', true); return null; }
      if (x === null) { say(msg, 'The X link should be an x.com or twitter.com link.', true); return null; }
      const num = k => (v(k) === '' ? null : Number(v(k)));
      return { link: id, name: v('name'), genre: v('genre'), ccu: Math.round(Number(v('ccu'))), visits: Math.round(Number(v('visits'))), discord_url: d || null, x_url: x || null,
        notes: v('notes') || null, avg_playtime_min: num('avg_playtime_min'), d1_retention: num('d1_retention'), est_monthly_robux: num('est_monthly_robux') };
    };
    sf.addEventListener('submit', e => {
      e.preventDefault();
      const msg = $('#submit-note');
      const row = readGameForm(sf, msg); if (!row) return;
      if (sf.universe_id.value) row.universe_id = Number(sf.universe_id.value);
      const dupe = games.find(g => placeId(g.link) === row.link);
      if (dupe) return say(msg, `"${dupe.name}" is already on the dashboard (${STATUS[dupe.status].toLowerCase()}, sent by ${byName(dupe)}).`, true);
      busy($('button[type=submit]', sf), async () => {
        const ok = await run(sb.from('games').insert({ ...row, submitted_by: me.id }), 'Sent for review.');
        if (ok) { sf.reset(); lookupFor = null; say($('#lookup-note'), ''); liveEff(); say(msg, 'Sent! You can follow it under Submissions.'); }
      });
    });

    /* ---------- submissions ---------- */
    let subFilter = 'pending';
    $$('#sub-chips button').forEach(b => b.addEventListener('click', () => {
      subFilter = b.dataset.f; $$('#sub-chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); renderSubs();
    }));
    $('#sub-mine').addEventListener('change', () => renderSubs());
    function renderSubs() {
      $('#sub-mine-wrap').hidden = !isStaff();
      const mineOnly = !isStaff() || $('#sub-mine').checked;
      $('#h-subs').textContent = isStaff() ? 'Review queue.' : 'Your submissions.';
      const list = games.filter(g => (subFilter === 'all' || g.status === subFilter) && (!mineOnly || g.submitted_by === me.id));
      $('#subs').replaceChildren(...list.map(g => el('article', { class: `sub ${g.status}` },
        el('div', { class: 'sub-top' }, pill(g.status, STATUS[g.status]), el('span', {}, ago(g.created_at))),
        el('h3', {}, g.name),
        el('p', {}, `${g.genre} · ${fmt(g.ccu)} CCU · ${fmt(g.visits)} visits · efficiency ${eff(g).toFixed(1)}`),
        g.rating || g.review_comment ? el('p', {}, stars(g.rating), g.review_comment ? ` “${g.review_comment}”` : '') : '',
        socials(g),
        el('div', { class: 'sub-foot' }, el('span', {}, `by ${byName(g)}`),
          el('button', { type: 'button', class: `btn btn-sm ${isStaff() && g.status === 'pending' ? 'btn-red' : 'btn-ghost'}`, onclick: () => openGame(g.id) }, isStaff() && g.status === 'pending' ? 'REVIEW' : 'DETAILS')))));
      $('#subs-empty').hidden = list.length > 0;
      $('#subs-empty').textContent = subFilter === 'pending' ? (isStaff() ? 'Nothing waiting for review. 🎉' : 'None of your games are waiting.') : 'Nothing here.';
    }

    /* ---------- outreach ---------- */
    const contactSelect = (g, label) => el('select', { 'aria-label': label || `Outreach status for ${g.name}`, onchange: e => run(sb.from('games').update({ contact_status: e.target.value }).eq('id', g.id), 'Outreach updated.') },
      Object.entries(CONTACT).map(([k, t]) => el('option', { value: k, selected: g.contact_status === k }, t)));
    function renderOutreach() {
      const gems = approved();
      $('#outreach').replaceChildren(...Object.entries(CONTACT).map(([k, t]) => {
        const list = gems.filter(g => g.contact_status === k).sort((a, b) => eff(b) - eff(a));
        return el('div', { class: 'lane' }, el('div', { class: 'lane-head' }, pill(k, t), el('span', { class: 'hint' }, list.length)),
          list.map(g => el('div', { class: 'lane-card' }, openBtn(g),
            el('small', {}, `${fmt(g.ccu)} CCU · eff ${eff(g).toFixed(1)}${g.contacted_by ? ' · ' + nameOf(g.contacted_by) : ''}`), socials(g), contactSelect(g))));
      }));
    }

    /* ---------- leaderboard ---------- */
    function renderLeader() {
      const rows = new Map();
      const row = (key, name) => { if (!rows.has(key)) rows.set(key, { key, name, total: 0, ok: 0, stars: 0, deals: 0 }); return rows.get(key); };
      games.forEach(g => {
        const r = row(g.legacy_by ? 'legacy:' + g.legacy_by : g.submitted_by, byName(g));
        r.total++; if (g.status === 'approved') { r.ok++; r.stars += g.rating || 0; }
        if (g.contact_status === 'deal' && g.contacted_by) row(g.contacted_by, nameOf(g.contacted_by)).deals++;
      });
      const list = [...rows.values()].map(r => ({ ...r, points: r.ok * 3 + r.total + r.stars + r.deals * 5 })).filter(r => r.points > 0).sort((a, b) => b.points - a.points || b.ok - a.ok);
      $('#leader').replaceChildren(...list.map((r, i) => el('li', { class: r.key === me.id ? 'me-row' : '' },
        el('span', { class: 'pos' }, String(i + 1).padStart(2, '0')),
        el('span', { class: 'person' }, avatar(r.name), el('span', {}, el('b', {}, r.name), el('small', {}, `${r.ok} of ${r.total} approved${r.deals ? ` · ${r.deals} deal${r.deals > 1 ? 's' : ''}` : ''}`))),
        el('span', {}, el('small', {}, 'Points'), el('b', {}, r.points)),
        el('span', {}, el('small', {}, 'Approved'), el('b', {}, r.ok)),
        el('span', {}, el('small', {}, 'Hit rate'), el('b', {}, r.total ? Math.round((r.ok / r.total) * 100) + '%' : '—')))));
      $('#leader-empty').hidden = list.length > 0;
    }

    /* ---------- team ---------- */
    const canEditMember = t => isOwner() && t.id !== me.id && (me.role === 'founder' || !OWNER.includes(t.role));
    const roleOptions = (current) => Object.entries(ROLES).filter(([k]) => me.role === 'founder' || !OWNER.includes(k))
      .map(([k, t]) => el('option', { value: k, selected: current === k }, t));
    function renderTeam() {
      const pending = team.filter(t => t.status === 'pending');
      if (isOwner()) {
        $('#pending-list').replaceChildren(...pending.map(t => {
          const sel = el('select', { 'aria-label': `Role for ${t.username}` }, roleOptions('learning'));
          return el('div', { class: 'pending-row' },
            el('span', { class: 'person' }, avatar(t.username, t.discord_avatar), el('span', {}, el('b', {}, t.username), el('small', {}, `${emails.get(t.id) || '(Discord)'} · signed up ${ago(t.created_at)}`))),
            el('span', {}, el('small', { class: 'hint' }, 'Discord'), el('div', {}, t.discord ? `${t.discord}${t.discord_id ? ' ✓' : ''}` : '—'), t.roblox ? el('small', { class: 'hint' }, `Roblox: ${t.roblox}`) : ''),
            el('span', { class: 'row-btns' }, sel,
              el('button', { type: 'button', class: 'btn btn-ok btn-sm', onclick: () => run(sb.from('profiles').update({ status: 'approved', role: sel.value }).eq('id', t.id), `${t.username} is verified.`) }, 'VERIFY ✓'),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => confirm(`Decline ${t.username}'s account?`) && run(sb.from('profiles').update({ status: 'rejected' }).eq('id', t.id), 'Declined.') }, 'DECLINE')));
        }));
        $('#pending-empty').hidden = pending.length > 0;
      }
      const shown = team.filter(t => t.status !== 'pending' && (isOwner() || t.status === 'approved'))
        .sort((a, b) => Object.keys(ROLES).indexOf(a.role) - Object.keys(ROLES).indexOf(b.role) || a.username.localeCompare(b.username));
      $('#team-rows').replaceChildren(...shown.map(t => {
        const edit = canEditMember(t);
        return el('div', { class: 'tr', role: 'row' },
          el('span', { role: 'cell', class: 'person' }, avatar(t.username, t.discord_avatar), el('span', {}, el('b', {}, t.username, t.id === me.id ? ' (you)' : ''), isOwner() ? el('small', {}, emails.get(t.id) || '') : '')),
          el('span', { role: 'cell', 'data-label': 'Discord' }, t.discord ? `${t.discord}${t.discord_id ? ' ✓' : ''}` : '—'),
          el('span', { role: 'cell', 'data-label': 'Roblox' }, t.roblox || '—'),
          el('span', { role: 'cell', 'data-label': 'Role' }, edit
            ? el('select', { 'aria-label': `Role for ${t.username}`, onchange: e => run(sb.from('profiles').update({ role: e.target.value }).eq('id', t.id), 'Role updated.') }, roleOptions(t.role))
            : pill(OWNER.includes(t.role) ? 'owner' : t.role === 'learning' ? 'learning' : '', ROLES[t.role] || t.role)),
          el('span', { role: 'cell', 'data-label': 'Status' }, edit
            ? el('select', { 'aria-label': `Access for ${t.username}`, onchange: e => run(sb.from('profiles').update({ status: e.target.value }).eq('id', t.id), 'Access updated.') },
              [['approved', 'Active'], ['suspended', 'Paused'], ['rejected', 'Declined']].map(([k, l]) => el('option', { value: k, selected: t.status === k }, l)))
            : pill(t.status === 'approved' ? 'approved' : t.status, t.status === 'approved' ? 'Active' : t.status === 'suspended' ? 'Paused' : 'Declined')),
          el('span', { role: 'cell', 'data-label': 'Joined' }, day(t.approved_at || t.created_at)));
      }));
    }

    function renderActivity() { if (isStaff()) $('#feed-full').replaceChildren(...activity.map(feedRow)); }

    /* ---------- account ---------- */
    function renderAccount() {
      const f = $('#profile-form');
      if (!document.activeElement || !f.contains(document.activeElement)) {
        f.username.value = me.username; f.discord.value = me.discord || ''; f.roblox.value = me.roblox || '';
      }
      $('#acc-email').textContent = user.email || 'Discord account';
      $('#password-form').email.value = user.email || '';
      paintBotDot($('#acc-bot-dot'), botStatus);
      const linked = !!me.discord_id;
      $('#acc-link-discord').hidden = linked;
      $('#acc-bot-code').hidden = linked;
      $('#acc-sync-now').hidden = !linked;
      $('#acc-discord-status').textContent = linked
        ? `Linked to ${me.discord || me.discord_id} (ID: ${me.discord_id})${me.discord_synced_at ? ` · last synced ${ago(me.discord_synced_at)}` : ''}.${me.discord_sync_note ? ' ' + me.discord_sync_note : ''}`
        : 'Not linked yet. Connect your Discord account so your RUSHED server role (Learning, Scout, Scout Lead, etc.) stays synced automatically.';
    }
    $('#acc-link-discord').addEventListener('click', e => linkDiscordIdentity(e.currentTarget, $('#acc-discord-note')));
    $('#acc-bot-code').addEventListener('click', e => showLinkCode(e.currentTarget, $('#acc-code-out'), $('#acc-discord-note')));
    $('#acc-sync-now').addEventListener('click', e => triggerDiscordSync(e.currentTarget, $('#acc-discord-note'), async () => {
      const prevRole = me.role, prevSync = me.discord_synced_at;
      await loadAll();
      if (me.status !== 'approved') { await route((await sb.auth.getSession()).data.session); return true; }
      renderAll();
      if (me.discord_synced_at !== prevSync || me.role !== prevRole) {
        say($('#acc-discord-note'), `Synced! Current role: ${ROLES[me.role] || me.role}.`);
        return true;
      }
      return false;
    }));
    $('#profile-form').addEventListener('submit', e => {
      e.preventDefault();
      const f = e.currentTarget, msg = $('#profile-note');
      if (!f.username.value.trim()) return say(msg, 'Your display name can\'t be empty.', true);
      busy($('button[type=submit]', f), async () => {
        const ok = await run(sb.from('profiles').update({ username: f.username.value.trim(), discord: f.discord.value.trim().replace(/^@/, '') || null, roblox: f.roblox.value.trim() || null }).eq('id', me.id));
        if (ok) say(msg, 'Saved.');
      });
    });
    $('#password-form').addEventListener('submit', e => {
      e.preventDefault();
      const f = e.currentTarget, msg = $('#password-note');
      if (f.password.value.length < 8) return say(msg, 'Use at least 8 characters.', true);
      if (f.password.value !== f.repeat.value) return say(msg, 'The two passwords don\'t match.', true);
      busy($('button[type=submit]', f), async () => {
        const { error } = await sb.auth.updateUser({ password: f.password.value });
        if (error) return say(msg, friendly(error), true);
        f.password.value = ''; f.repeat.value = ''; say(msg, 'Password changed.');
      });
    });

    /* ---------- settings (owners) ---------- */
    let settingsLoaded = false;
    async function renderSettings() {
      if (settingsLoaded) return;
      const { data, error } = await sb.rpc('get_settings');
      if (error) return say($('#settings-note'), friendly(error), true);
      settingsLoaded = true;
      paintLocal();
      const f = $('#settings-form');
      ['signup', 'submit', 'review', 'deal'].forEach(k => { f['n_' + k].checked = data['notify_' + k]; });
      $('#hook-state').textContent = data.webhook_set ? 'WEBHOOK CONNECTED ✓' : 'NO WEBHOOK YET';
      const df = $('#discord-sync-form');
      if (df) {
        const dot = $('#settings-bot-dot');
        dot.classList.toggle('on', !!data.bot_online);
        dot.textContent = data.bot_online ? `Bot online · ${ago(data.bot_last_seen)}` : (data.bot_last_seen ? `Bot offline · last seen ${ago(data.bot_last_seen)}` : 'Bot not connected yet');
        df.guild_id.value = data.discord_guild_id || CFG.discordGuildId || '1573726328954294395';
        const map = data.discord_role_map || {};
        ['founder', 'co_founder', 'management', 'scout_lead', 'scout', 'learning'].forEach(k => {
          if (df['role_' + k]) df['role_' + k].value = map[k] || '';
        });
        df.auto_approve.checked = data.discord_auto_approve !== false;
        df.auto_pause.checked = data.discord_auto_pause !== false;
      }
    }
    $('#discord-sync-form').addEventListener('submit', e => {
      e.preventDefault();
      const df = e.currentTarget, msg = $('#discord-sync-note');
      const guild_id = df.guild_id.value.trim();
      if (!/^\d{17,22}$/.test(guild_id)) return say(msg, 'Server ID must be a 17–22 digit Discord ID.', true);
      const role_map = {};
      for (const k of ['founder', 'co_founder', 'management', 'scout_lead', 'scout', 'learning']) {
        const v = df['role_' + k].value.trim();
        if (v) {
          if (!/^\d{17,22}$/.test(v)) return say(msg, `${ROLES[k]} Role ID must be a 17–22 digit Discord Role ID (or leave blank to auto-match by name).`, true);
          role_map[k] = v;
        }
      }
      busy($('button[type=submit]', df), async () => {
        const { error } = await sb.rpc('save_discord_sync_settings', {
          guild_id, role_map, auto_approve: df.auto_approve.checked, auto_pause: df.auto_pause.checked,
        });
        if (error) return say(msg, friendly(error), true);
        settingsLoaded = false; await renderSettings();
        say(msg, 'Saved! The Discord bot picks up these settings automatically.');
      });
    });
    const saveSettings = async (webhook, okText) => {
      const f = $('#settings-form'), msg = $('#settings-note');
      const { error } = await sb.rpc('save_settings', { webhook, n_signup: f.n_signup.checked, n_submit: f.n_submit.checked, n_review: f.n_review.checked, n_deal: f.n_deal.checked });
      if (error) return say(msg, friendly(error), true);
      f.webhook.value = ''; settingsLoaded = false; await renderSettings(); say(msg, okText);
    };
    $('#settings-form').addEventListener('submit', e => {
      e.preventDefault();
      const v = e.currentTarget.webhook.value.trim();
      busy($('button[type=submit]', e.currentTarget), () => saveSettings(v || null, 'Saved.'));
    });
    $('#hook-clear').addEventListener('click', () => confirm('Remove the Discord webhook? Notifications will stop.') && saveSettings('', 'Webhook removed.'));
    $('#hook-test').addEventListener('click', e => busy(e.currentTarget, async () => {
      const { error } = await sb.rpc('test_webhook');
      say($('#settings-note'), error ? friendly(error) : 'Test sent. Check your Discord channel.', !!error);
    }));
    $('#import-file').addEventListener('change', async e => {
      const file = e.target.files[0]; e.target.value = '';
      const msg = $('#import-note');
      if (!file) return;
      let data;
      try { data = JSON.parse(await file.text()); } catch { return say(msg, 'That file isn\'t a dashboard backup.', true); }
      const subs = Array.isArray(data && data.submissions) ? data.submissions : null;
      if (!subs) return say(msg, 'That file isn\'t a dashboard backup.', true);
      importSubs(subs);
    });
    // The old dashboard saved games in this browser on the same site, so they can be read directly.
    const localSubs = () => { try { const v = JSON.parse(localStorage.getItem('rushed-submissions')); return Array.isArray(v) ? v : []; } catch { return []; } };
    $('#import-local').addEventListener('click', () => importSubs(localSubs()));
    const paintLocal = () => { const n = localSubs().length; $('#import-local').hidden = !n; $('#import-local').textContent = `IMPORT ${n} GAME${n === 1 ? '' : 'S'} FOUND IN THIS BROWSER`; };
    async function importSubs(subs) {
      const msg = $('#import-note');
      const have = new Set(games.map(g => placeId(g.link)));
      const rows = subs.filter(s => s && s.name && placeId(s.link) && !have.has(placeId(s.link))).map(s => ({
        name: String(s.name).slice(0, 120), link: placeId(s.link), genre: String(s.genre || 'Other').slice(0, 40), ccu: Math.max(0, Math.round(Number(s.ccu) || 0)), visits: Math.max(0, Math.round(Number(s.visits) || 0)),
        notes: s.notes ? String(s.notes).slice(0, 2000) : null, status: ['pending', 'approved', 'rejected'].includes(s.status) ? s.status : 'pending',
        rating: s.rating >= 1 && s.rating <= 5 ? Math.round(s.rating) : null, review_comment: s.comment ? String(s.comment).slice(0, 1000) : null,
        legacy_by: String(s.by || 'old dashboard').slice(0, 40), submitted_by: me.id, created_at: s.date && !isNaN(new Date(s.date)) ? new Date(s.date).toISOString() : undefined,
      }));
      if (!rows.length) return say(msg, 'Nothing new to import. Those games are already here.');
      if (!confirm(`Import ${rows.length} game${rows.length > 1 ? 's' : ''} from the old dashboard?`)) return;
      say(msg, 'Importing…');
      const ok = await run(sb.from('games').insert(rows));
      say(msg, ok ? `Imported ${rows.length} game${rows.length > 1 ? 's' : ''}.` : 'Import failed.', !ok);
    }

    /* ---------- game details dialog ---------- */
    const dlg = $('#dlg');
    $('#dlg-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    let openId = null;
    dlg.addEventListener('close', () => { openId = null; });

    const chart = (list, key, label, color) => {
      const box = el('div', { class: 'chart' }, el('b', {}, label));
      if (list.length < 2) { box.append(el('p', { class: 'empty' }, 'Not enough history yet. Linked games get a new point about every hour.')); return box; }
      const W = 300, H = 110, P = 4;
      const t0 = new Date(list[0].recorded_at).getTime(), t1 = new Date(list[list.length - 1].recorded_at).getTime() || t0 + 1;
      const vals = list.map(s => Number(s[key])), lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
      const pts = list.map((s, i) => [P + ((new Date(s.recorded_at).getTime() - t0) / (t1 - t0 || 1)) * (W - P * 2), P + (1 - (vals[i] - lo) / span) * (H - P * 2)]);
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', `0 0 ${W} ${H + 18}`); svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `${label}: from ${fmt(vals[0])} on ${day(list[0].recorded_at)} to ${fmt(vals[vals.length - 1])} on ${day(list[list.length - 1].recorded_at)}`);
      const add = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); if (text != null) n.textContent = text; svg.append(n); return n; };
      [P, H / 2, H - P].forEach(y => add('line', { x1: 0, x2: W, y1: y, y2: y, class: 'grid' }));
      const line = pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ');
      add('polygon', { points: `${pts[0][0]},${H - P} ${line} ${pts[pts.length - 1][0]},${H - P}`, fill: color, opacity: '.12' });
      add('polyline', { points: line, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      pts.forEach((p, i) => add('circle', { cx: p[0], cy: p[1], r: 2.6, fill: color }).append(Object.assign(document.createElementNS(ns, 'title'), { textContent: `${fmt(vals[i])} · ${new Date(list[i].recorded_at).toLocaleString()}` })));
      add('text', { x: 0, y: H + 14, class: 'axis' }, day(list[0].recorded_at));
      add('text', { x: W, y: H + 14, class: 'axis', 'text-anchor': 'end' }, day(list[list.length - 1].recorded_at));
      add('text', { x: 0, y: 10, class: 'axis' }, 'max ' + fmt(hi));
      box.append(svg);
      return box;
    };
    const metric = (label, value, small) => el('div', { class: 'metric' }, el('span', {}, label), el('b', {}, value), small ? el('small', {}, small) : '');

    async function openGame(id) {
      const g = games.find(x => x.id === id); if (!g) return;
      openId = id;
      const since = new Date(Date.now() - 45 * 86400e3).toISOString();
      const [h, rb] = await Promise.all([
        sb.from('game_stats').select('ccu,visits,recorded_at').eq('game_id', g.id).gte('recorded_at', since).order('recorded_at', { ascending: false }).limit(1000),
        g.universe_id ? sb.from('roblox_games').select(RBX_COLS).eq('universe_id', g.universe_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      if (openId !== id) return;
      const hist = (h.data || []).reverse();
      const live = rb.data;
      const mine = g.submitted_by === me.id && !g.legacy_by;
      const canEdit = isStaff() || (mine && g.status === 'pending');
      const canDelete = isOwner() || (mine && g.status === 'pending');
      $('#dlg-status').textContent = `${STATUS[g.status].toUpperCase()} · ${g.genre.toUpperCase()}`;
      $('#dlg-title').textContent = g.name;
      $('#dlg-sub').replaceChildren(`Sent by ${byName(g)} · ${ago(g.created_at)}`, g.reviewed_by ? ` · reviewed by ${nameOf(g.reviewed_by)}` : '');
      const body = $('#dlg-body');
      const sections = [
        el('div', { class: 'row-btns' }, socials(g), starBtnDlg(g)),
        el('div', { class: 'metrics' },
          metric('CCU', fmt(g.ccu), `updated ${ago(hist.length ? hist[hist.length - 1].recorded_at : g.updated_at)}`),
          metric('Visits', fmt(g.visits)),
          metric('Efficiency factor', eff(g).toFixed(2), verdict(eff(g))),
          metric('CCU growth (7d)', growthText(growth(g)), points(g) < 2 ? 'needs 2+ updates' : `${points(g)} data points`),
          metric('Avg playtime', g.avg_playtime_min != null ? `${g.avg_playtime_min} min` : '—'),
          metric('Day-1 retention', g.d1_retention != null ? `${g.d1_retention}%` : '—'),
          metric('Est. monthly Robux', g.est_monthly_robux != null ? fmt(g.est_monthly_robux) : '—'),
          metric('Rating', g.rating ? stars(g.rating) : '—')),
        el('div', { class: 'charts' }, chart(hist, 'ccu', 'CCU history', '#f34b3f'), chart(hist, 'visits', 'Visits history', '#7658ef')),
        live ? el('div', { class: 'metrics' },
          metric('Likes', likeText(live), live.up_votes != null ? `${fmt(live.up_votes)} up · ${fmt(live.down_votes)} down` : ''),
          metric('Favorites', live.favorites != null ? fmt(live.favorites) : '—'),
          metric('Last Roblox update', live.updated ? ago(live.updated) : '—', live.created ? `made ${new Date(live.created).toLocaleDateString()}` : ''),
          metric('Creator', live.creator_name || '—', live.creator_type === 'User' ? 'solo developer' : live.creator_type === 'Group' ? 'group' : '')) : '',
        el('p', { class: 'muted small' }, g.universe_id ? `Connected to Roblox. CCU and visits update automatically about once an hour${live && live.last_synced ? ` (last ${ago(live.last_synced)})` : ''}.` : 'Linking to Roblox… numbers start updating automatically within a few minutes.'),
        g.notes ? el('p', { class: 'notes' }, g.notes) : '',
        g.review_comment ? el('p', { class: 'notes' }, `“${g.review_comment}”, ${nameOf(g.reviewed_by)}`) : '',
      ];

      // update stats (scouts & above only — Learning is view-only)
      if (isScout()) {
        const sForm = el('form', { class: 'inline', novalidate: true },
          el('label', {}, 'Current CCU', el('input', { name: 'ccu', type: 'number', min: 0, value: g.ccu, required: true })),
          el('label', {}, 'Total visits', el('input', { name: 'visits', type: 'number', min: 0, value: g.visits, required: true })),
          el('button', { class: 'btn btn-red', type: 'submit' }, 'ADD SNAPSHOT'));
        const sNote = el('p', { class: 'note', role: 'status' });
        sForm.addEventListener('submit', e => {
          e.preventDefault();
          const c = Number(sForm.ccu.value), v = Number(sForm.visits.value);
          if (sForm.ccu.value === '' || sForm.visits.value === '' || c < 0 || v < 0) return say(sNote, 'Enter the CCU and visits from the Roblox page.', true);
          busy($('button', sForm), async () => { if (await run(sb.from('game_stats').insert({ game_id: g.id, ccu: Math.round(c), visits: Math.round(v), recorded_by: me.id }), 'Stats updated.')) reopen(); });
        });
        sections.push(el('section', { class: 'dlg-sec' }, el('h3', {}, 'Add stats by hand'), el('p', { class: 'muted' }, 'Not needed for linked games, but you can add a snapshot any time. Each one adds a point to the charts.'), sForm, sNote));
      }

      // outreach (approved games — editable by scouts & above, read-only for learning)
      if (g.status === 'approved') {
        sections.push(el('section', { class: 'dlg-sec' }, el('h3', {}, 'Outreach'),
          isScout()
            ? el('div', { class: 'inline' }, el('label', {}, 'Status', contactSelect(g, 'Outreach status')),
                el('p', { class: 'muted' }, g.contacted_by ? `Last changed by ${nameOf(g.contacted_by)} ${ago(g.contacted_at)}` : 'Nobody has reached out yet.'))
            : el('p', { class: 'muted' }, `Status: ${CONTACT[g.contact_status] || g.contact_status}${g.contacted_by ? ` · updated by ${nameOf(g.contacted_by)} ${ago(g.contacted_at)}` : ''}`)));
      }

      // review (staff)
      if (isStaff()) {
        let rating = g.rating || 0;
        const rate = el('div', { class: 'rate', role: 'group', 'aria-label': 'Rating' });
        const paint = () => rate.replaceChildren(...[1, 2, 3, 4, 5].map(n => el('button', { type: 'button', class: n <= rating ? 'on' : '', 'aria-label': `${n} star${n > 1 ? 's' : ''}`, 'aria-pressed': String(n === rating), onclick: () => { rating = rating === n ? 0 : n; paint(); } }, n <= rating ? '★' : '☆')));
        paint();
        const comment = el('textarea', { rows: 2, maxlength: 1000, placeholder: 'Feedback for the scout (optional)' }, g.review_comment || '');
        const review = status => run(sb.from('games').update({ status, rating: rating || null, review_comment: comment.value.trim() || null }).eq('id', g.id), status === 'approved' ? 'Approved.' : status === 'rejected' ? 'Passed.' : 'Moved back to waiting.').then(ok => ok && reopen());
        sections.push(el('section', { class: 'dlg-sec' }, el('h3', {}, g.status === 'pending' ? 'Review' : 'Change review'), rate, el('label', {}, 'Comment', comment),
          el('div', { class: 'row-btns' },
            el('button', { type: 'button', class: 'btn btn-ok', onclick: () => review('approved') }, 'APPROVE ✓'),
            el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => review('rejected') }, 'PASS'),
            g.status !== 'pending' ? el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => review('pending') }, 'BACK TO WAITING') : '')));
      }

      // edit / delete
      if (canEdit || canDelete) {
        const tools = el('div', { class: 'row-btns' });
        if (canEdit) tools.append(el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => showEdit(g) }, 'EDIT DETAILS'));
        if (canDelete) tools.append(el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => confirm(`Delete "${g.name}"? This can't be undone.`) && run(sb.from('games').delete().eq('id', g.id), 'Deleted.').then(ok => ok && dlg.close()) }, 'DELETE'));
        sections.push(el('section', { class: 'dlg-sec' }, tools));
      }
      body.replaceChildren(...sections);
      if (!dlg.open) dlg.showModal();
    }
    const reopen = () => { if (openId) openGame(openId); };
    const starBtnDlg = g => { const b = starBtn(g); b.addEventListener('click', () => setTimeout(reopen, 400)); return b; };

    function showEdit(g) {
      const fields = [['name', 'Game name', 'text'], ['link', 'Roblox link or place ID', 'text'], ['genre', 'Genre', 'genre'], ['ccu', 'CCU', 'number'], ['visits', 'Visits', 'number'],
        ['discord_url', 'Discord invite', 'url'], ['x_url', 'X / Twitter', 'url'], ['avg_playtime_min', 'Avg playtime (min)', 'number'], ['d1_retention', 'Day-1 retention (%)', 'number'], ['est_monthly_robux', 'Est. monthly Robux', 'number']];
      const f = el('form', { class: 'form', novalidate: true });
      const grid = el('div', { class: 'form-grid' });
      fields.forEach(([k, label, type]) => {
        let input;
        if (type === 'genre') { input = el('select', { name: k, class: 'genre-select' }); }
        else input = el('input', { name: k, type, value: g[k] ?? '', min: type === 'number' ? 0 : null, step: type === 'number' ? 'any' : null });
        grid.append(el('label', {}, label, input));
      });
      f.append(grid, el('label', {}, 'Notes', el('textarea', { name: 'notes', rows: 3, maxlength: 2000 }, g.notes || '')));
      const note = el('p', { class: 'note', role: 'status' });
      f.append(el('div', { class: 'row-btns' }, el('button', { class: 'btn btn-red', type: 'submit' }, 'SAVE ↗'), el('button', { class: 'btn btn-ghost', type: 'button', onclick: reopen }, 'CANCEL')), note);
      $('#dlg-body').replaceChildren(f);
      fillGenreSelects(); f.genre.value = g.genre;
      f.addEventListener('submit', e => {
        e.preventDefault();
        const row = readGameForm(f, note); if (!row) return;
        const dupe = games.find(x => x.id !== g.id && placeId(x.link) === row.link);
        if (dupe) return say(note, `That Roblox game is already on the dashboard as "${dupe.name}".`, true);
        busy($('button[type=submit]', f), async () => { if (await run(sb.from('games').update(row).eq('id', g.id), 'Saved.')) reopen(); });
      });
    }
  }
})();
