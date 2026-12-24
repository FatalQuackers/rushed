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
  // Same setting as the main site: dark unless someone picks light.
  const themeBtn = $('#theme-btn');
  if (themeBtn) themeBtn.addEventListener('click', () => {
    const light = document.documentElement.getAttribute('data-theme') !== 'light';
    if (light) document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem('rushed-theme-v2', light ? 'light' : 'dark'); } catch {}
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
    if (/manual linking is disabled/i.test(m)) return 'Direct Discord linking isn\'t turned on in Supabase yet. Use "Link with /link code" instead, or enable Manual Linking in Supabase Auth settings.';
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
    const RBX_COLS = 'universe_id,place_id,name,creator_name,creator_type,genre,subgenre,playing,visits,favorites,up_votes,down_votes,created,updated,growth_7d,sources,last_synced,thumb_url,icon_url,dismissed_by,dismissed_at';
    const RBX_COLS_LEGACY = 'universe_id,place_id,name,creator_name,creator_type,genre,subgenre,playing,visits,favorites,up_votes,down_votes,created,updated,growth_7d,sources,last_synced,dismissed_by,dismissed_at';
    let user = null, me = null, botStatus = null;
    let team = [], games = [], growthBy = new Map(), watch = new Set(), activity = [], emails = new Map(), rbx = [], rbxStatus = null;
    let trainingProg = [], trials = [];
    const HIDDEN_GAME_LABEL = '__hidden__';
    let dTickets = [], dForms = [], dFormSubs = [], dBotMsgs = [], siteGames = [], hiddenSiteGames = [], ticketsSchemaErr = null, botMsgSchemaErr = null, siteGamesSchemaErr = null;
    let loadedAt = 0, pendingPollTimer = null;
    const ROLES = { founder: 'Founder', co_founder: 'Co-Founder', management: 'Management', scout_lead: 'Scout Lead', scout: 'Scout', learning: 'Learning' };
    const OWNER = ['founder', 'co_founder'];
    const STAFF = [...OWNER, 'management', 'scout_lead'];
    const isFounder = () => !!me && me.role === 'founder';
    const isOwner = () => !!me && OWNER.includes(me.role);
    const isStaff = () => !!me && STAFF.includes(me.role);
    const isScout = () => !!me && me.role !== 'learning';
    const isLearning = () => !!me && me.role === 'learning';
    const isIncomeViewer = () => !!me && [...OWNER, 'management'].includes(me.role);
    const CONTACT = { none: 'Not contacted', contacted: 'Contacted', talking: 'In talks', deal: 'Deal closed', declined: 'Declined' };
    const STATUS = { pending: 'Waiting', approved: 'Approved', rejected: 'Passed' };
    const TRIAL_STATUS = { pending: 'Waiting for review', passed: 'Passed', needs_work: 'Needs work' };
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
            try { await navigator.clipboard.writeText(cmd); e.currentTarget.textContent = 'Copied'; } catch {}
          } }, 'Copy')),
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
      $('#pending-eyebrow').textContent = blocked ? (status === 'rejected' ? 'Access declined' : 'Access paused') : 'Waiting for verification';
      $('#pending-title').textContent = blocked ? 'No dashboard access right now.' : (prof && prof.discord_id ? 'Syncing your Discord role…' : 'You\'re almost in.');
      $('#pending-body').hidden = blocked;
      if (blocked && !$('#blocked-msg')) $('#pending-body').after(el('p', { id: 'blocked-msg', class: 'muted', text: (prof && prof.discord_sync_note) || 'Dashboard access is paused for this account. If you have a Learning or Scout role in the RUSHED Discord, press Sync role now above.' }));
      else if (blocked && $('#blocked-msg')) $('#blocked-msg').textContent = (prof && prof.discord_sync_note) || 'Dashboard access is paused for this account. If you have a Learning or Scout role in the RUSHED Discord, press Sync role now above.';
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
    const verdict = r => (r >= 5 ? 'Exceptional standout target' : r >= 2 ? 'Strong, worth a closer look' : r >= 1 ? 'Promising' : 'Low for now');
    const stars = n => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '');
    const placeId = link => { const v = String(link || '').trim(); const m = v.match(/^\d+$/) || v.match(/roblox\.com\/(?:[a-z-]+\/)?games\/(\d+)/i); return m ? (m[1] || m[0]) : null; };
    const robloxUrl = link => { const id = placeId(link); return id ? `https://www.roblox.com/games/${id}` : null; };
    const cxSlug = name => String(name || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game';
    const cxUrl = (uid, name) => (uid ? `https://creatorexchange.io/roblox-game/${uid}/${cxSlug(name)}` : `https://creatorexchange.io/search?search=${encodeURIComponent(name || '')}`);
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
      const [p, g, s, w, a, r, st, tp, tr, bs, dt, df, dfs, bm, sg] = await Promise.all([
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
        sb.from('discord_tickets').select('*').order('updated_at', { ascending: false }).limit(150),
        sb.from('discord_forms').select('*').order('id'),
        sb.from('discord_form_submissions').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('discord_bot_messages').select('*').order('created_at', { ascending: false }).limit(40),
        sb.from('site_games').select('*').order('created_at', { ascending: false }).limit(200),
      ]);
      const err = [p, g, s, w, a].find(x => x.error);
      if (err) { toast(friendly(err.error), true); return; }
      team = p.data; games = g.data; activity = a.data; watch = new Set(w.data.map(x => x.game_id));
      growthBy = new Map((s.data || []).map(x => [x.game_id, x]));
      if (r.error) {
        const fb = await fetchAll(() => sb.from('roblox_games').select(RBX_COLS_LEGACY).gte('playing', 10).not('last_synced', 'is', null).order('universe_id'));
        rbx = fb.error ? [] : fb.data;
      } else {
        rbx = r.data;
      }
      rbxStatus = st.error ? null : st.data;
      trainingProg = tp.error ? [] : tp.data;
      trials = tr.error ? [] : tr.data;
      botStatus = bs.error ? null : bs.data;
      dTickets = dt.error ? [] : dt.data;
      dForms = df.error ? [] : df.data;
      dFormSubs = dfs.error ? [] : dfs.data;
      dBotMsgs = bm.error ? [] : bm.data;
      const allSiteGames = sg.error ? [] : (sg.data || []);
      siteGames = allSiteGames.filter(x => x.label !== HIDDEN_GAME_LABEL);
      hiddenSiteGames = allSiteGames.filter(x => x.label === HIDDEN_GAME_LABEL);
      ticketsSchemaErr = dt.error || df.error ? (dt.error || df.error).message : null;
      botMsgSchemaErr = bm.error ? bm.error.message : null;
      siteGamesSchemaErr = sg.error ? sg.error.message : null;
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
      && !((v === 'messenger' || v === 'site-games') && !isFounder())
      && !(v === 'settings' && !isOwner())
      && !(v === 'income' && !isIncomeViewer())
      && !((v === 'activity' || v === 'tickets') && !isStaff())
      && !(['submit', 'submissions', 'outreach'].includes(v) && !isScout());
    function go() {
      if (!me || appView.hidden) return;
      let v = location.hash.slice(1) || 'overview';
      if (!allowed(v)) v = 'overview';
      $$('.view').forEach(n => { n.hidden = n.id !== `view-${v}`; });
      $$('[data-view]').forEach(a => { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
      $('#main').scrollTo?.(0, 0); window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', () => { setMenu(false); go(); });

    /* ---------- phone menu (works like the one on the public site) ---------- */
    const side = $('#side'), menuBtn = $('#menu-btn'), tools = $('#side-tools'), small = matchMedia('(max-width: 860px)');
    const toolsHome = tools.parentNode;
    function setMenu(open) {
      open = open && small.matches;
      side.classList.toggle('open', open);
      side.toggleAttribute('inert', small.matches && !open);
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      document.documentElement.classList.toggle('menu-open', open);
    }
    const layout = () => { if (small.matches) side.append(tools); else toolsHome.prepend(tools); setMenu(false); };
    small.addEventListener('change', layout); layout();
    menuBtn.addEventListener('click', () => setMenu(!side.classList.contains('open')));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && side.classList.contains('open')) { setMenu(false); menuBtn.focus(); } });
    side.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });

    /* ---------- render ---------- */
    function renderAll() {
      if (!me) return;
      $$('[data-founder]').forEach(n => { n.hidden = !isFounder(); });
      $$('[data-owner]').forEach(n => { n.hidden = !isOwner(); });
      $$('[data-staff]').forEach(n => { n.hidden = !isStaff(); });
      $$('[data-scout]').forEach(n => { n.hidden = !isScout(); });
      $$('[data-income]').forEach(n => { n.hidden = !isIncomeViewer(); });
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
      const openTicketsCount = dTickets.filter(t => t.status === 'open').length + dFormSubs.filter(s => s.status === 'pending').length;
      const bTkt = $('#badge-tickets');
      if (bTkt) { bTkt.textContent = openTicketsCount; bTkt.hidden = !(isStaff() && openTicketsCount); }
      renderOverview(); initTools(); renderTraining(); renderGems(); renderSuggest(); renderSubs(); renderOutreach(); renderLeader(); renderTeam(); renderTicketsAndForms(); renderMessenger(); renderSiteGames(); renderSiteGroups(); renderActivity(); renderAccount(); renderIncome();
      if (isOwner()) renderSettings();
    }

    /* ---------- Scout Tools (Discovery Valuation, Scripts, Calculators, Lookup & Bot Commands) ---------- */
    let toolsReady = false;
    function initTools() {
      if (toolsReady) return;
      toolsReady = true;

      const money = n => '$' + Math.round(Number(n) || 0).toLocaleString();
      const copyWithFeedback = async (text, btn, idleText) => {
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = idleText; }, 1800);
        } catch {
          toast('Could not copy automatically — select the text and press Ctrl+C.', true);
        }
      };

      // Sub-tab + Search state
      let activeToolTab = 'valuation';
      let activeScriptCat = 'all';
      let activeScriptId = 'discovery_questions';
      let scriptDirty = false;
      const searchInput = $('#tools-search');
      const searchClear = $('#tools-search-clear');
      const searchStatus = $('#tools-search-status');
      const searchEmpty = $('#tools-search-empty');

      const OWNER_META = {
        sole:      { label: 'Sole owner (100%)',          mult:  0.5,  note: 'Sole owner — clean, fast transfer (+0.5x)' },
        group:     { label: 'Studio / Multi-dev group',   mult: -0.25, note: 'Group-owned — verify Rank 255 holder (-0.25x)' },
        co_owners: { label: 'Co-owners / Rev-share',      mult: -0.5,  note: 'Rev-share partners — all owners must sign off (-0.5x)' },
        investors: { label: 'Investors / Revenue split',  mult: -1.0,  note: 'External investors — buyout & cap-table risk (-1.0x)' },
      };
      const TRAFFIC_META = {
        organic: { label: 'Mostly organic',          mult:  1.0, note: 'Mostly organic traffic — strong algorithm signal (+1.0x)' },
        mixed:   { label: 'Mixed (Organic + Ads)',   mult:  0.0, note: 'Mixed organic + sponsor traffic (neutral)' },
        paid:    { label: 'Mostly paid ads/sponsors', mult: -1.5, note: 'Ad-dependent traffic — risk of CCU drop (-1.5x)' },
      };

      // 1. Deal Discovery & Valuation Calculator (5 Discovery Questions)
      let lastDiscovery = null;
      const calcDiscovery = () => {
        const gameName = $('#dv-game').value.trim() || '[Game Name]';
        const ownerKey = $('#dv-owner').value;
        const owner = OWNER_META[ownerKey] || OWNER_META.sole;
        const grossRobux = Math.max(0, Number($('#dv-robux').value) || 0);
        const cut = Math.max(0, Math.min(90, Number($('#dv-cut').value) || 0));
        const directUsdRaw = $('#dv-usd-override').value.trim();
        const monthlyDevEx = directUsdRaw !== ''
          ? Math.max(0, Number(directUsdRaw) || 0)
          : grossRobux * (1 - cut / 100) * 0.0035;
        const sessionMin = Math.max(0, Number($('#dv-session').value) || 0);
        const d1 = Math.max(0, Math.min(100, Number($('#dv-d1').value) || 0));
        const d7 = Math.max(0, Math.min(100, Number($('#dv-d7').value) || 0));
        const trafficKey = $('#dv-traffic').value;
        const traffic = TRAFFIC_META[trafficKey] || TRAFFIC_META.organic;
        const adSpend = Math.max(0, Number($('#dv-ads').value) || 0);
        const ask = Math.max(0, Number($('#dv-ask').value) || 0);
        const feePct = Math.max(0, Math.min(50, Number($('#dv-fee').value) || 0));

        const netProfit = Math.max(0, monthlyDevEx - adSpend);
        const adRatio = monthlyDevEx > 0 ? Math.round((adSpend / monthlyDevEx) * 100) : 0;

        let retTier = 'Average', retMult = 0;
        if (d1 >= 20 || d7 >= 8 || sessionMin >= 15) { retTier = 'Elite'; retMult = 1.5; }
        else if (d1 >= 12 || d7 >= 4 || sessionMin >= 9) { retTier = 'Strong'; retMult = 0.75; }
        else if (d1 < 7 && sessionMin < 5 && (d1 > 0 || sessionMin > 0)) { retTier = 'Weak'; retMult = -1.25; }

        const lowMult = Math.max(2.0, Math.min(12.0, 4.5 + owner.mult + traffic.mult + retMult));
        const highMult = Math.max(lowMult + 2.0, Math.min(14.0, 7.5 + owner.mult + traffic.mult + retMult));
        const fairLow = netProfit * lowMult;
        const fairHigh = netProfit * highMult;
        const fairMid = (fairLow + fairHigh) / 2;
        const impliedMult = netProfit > 0 && ask > 0 ? ask / netProfit : null;

        const pillEl = $('#dv-verdict-pill');
        let verdictLabel = 'Pre-revenue', verdictCls = 'pending', headline = 'Pre-revenue / growth potential', subline = 'Value based on retention, organic traction, and monetization upside.';
        if (netProfit > 0) {
          if (ask <= 0) {
            verdictLabel = 'Ready to offer'; verdictCls = 'fair-deal';
            headline = `Suggested opening range: ${money(fairLow)} – ${money(fairHigh)}`;
            subline = `Based on ${lowMult.toFixed(1)}x–${highMult.toFixed(1)}x monthly net profit (${money(netProfit)}/mo).`;
          } else if (ask <= fairLow * 1.05) {
            verdictLabel = 'Strong buy'; verdictCls = 'strong-buy';
            headline = `${money(ask)} is below/at the low end of fair value (${money(fairLow)}–${money(fairHigh)})`;
            subline = `Fast ${impliedMult.toFixed(1)}-month payback — prioritize handing this to Founders immediately!`;
          } else if (ask <= fairHigh) {
            verdictLabel = 'Fair deal'; verdictCls = 'fair-deal';
            headline = `${money(ask)} sits inside fair value (${money(fairLow)}–${money(fairHigh)})`;
            subline = `Solid ${impliedMult.toFixed(1)}-month payback. Worth moving straight to Founder review.`;
          } else if (ask <= fairHigh * 1.45) {
            verdictLabel = 'Negotiate'; verdictCls = 'negotiate';
            headline = `${money(ask)} is above target — counter near ${money(fairLow)}–${money(fairMid)}`;
            subline = `Implied ${impliedMult.toFixed(1)}x monthly profit. Use the Soft Counter script to anchor closer to fair value.`;
          } else {
            verdictLabel = 'Overpriced'; verdictCls = 'overpriced';
            headline = `${money(ask)} is well above fair value (${money(fairLow)}–${money(fairHigh)})`;
            subline = `Implied ${impliedMult.toFixed(1)}x payback. Ask if they're open to rev-share or a lower buyout.`;
          }
        }
        pillEl.className = `pill ${verdictCls}`;
        pillEl.textContent = verdictLabel;
        $('#dv-headline').textContent = headline;
        $('#dv-subline').textContent = subline;

        $('#dv-net-profit').textContent = `${money(netProfit)}/mo`;
        $('#dv-rev-sub').textContent = monthlyDevEx > 0
          ? `${money(monthlyDevEx)} DevEx · ${adSpend > 0 ? `${adRatio}% ad spend` : '0% ad spend'}`
          : 'Enter monthly Robux or DevEx USD';
        $('#dv-fair-range').textContent = netProfit > 0 ? `${money(fairLow)} – ${money(fairHigh)}` : 'Retention play';
        $('#dv-mult-sub').textContent = `${lowMult.toFixed(1)}x – ${highMult.toFixed(1)}x net monthly profit`;
        $('#dv-payback').textContent = impliedMult != null ? `${impliedMult.toFixed(1)} mo` : '—';
        $('#dv-ask-sub').textContent = ask > 0 ? `Ballpark ask: ${money(ask)}` : 'No ballpark ask entered';

        const basisPrice = ask > 0 ? ask : fairMid;
        const scoutPay = basisPrice * (feePct / 100);
        $('#dv-commission').textContent = basisPrice > 0 ? money(scoutPay) : '—';
        $('#dv-commission-sub').textContent = ask > 0 && netProfit > 0
          ? `${feePct}% of ask (${money(fairMid * feePct / 100)} at fair mid)`
          : `${feePct}% finder's fee estimate`;

        const signals = [
          owner.note,
          traffic.note,
          `${retTier} retention (Session ${sessionMin}m · D1 ${d1}% · D7 ${d7}%)`,
        ];
        if (monthlyDevEx > 0 && adSpend === 0) signals.push('Zero ad spend — 100% organic profit margin');
        else if (adRatio >= 40) signals.push(`High ad spend (${adRatio}% of revenue) — verify ROAS`);
        if (netProfit > 0 && ask > fairHigh) signals.push(`Suggested counter: ${money(fairLow)} – ${money(fairMid)}`);
        $('#dv-why').replaceChildren(...signals.map(s => el('li', {}, s)));

        lastDiscovery = {
          gameName, ownerLabel: owner.label, grossRobux, directUsdRaw, monthlyDevEx, adSpend, netProfit,
          sessionMin, d1, d7, retTier, trafficLabel: traffic.label, ask, fairLow, fairHigh, fairMid,
          impliedMult, verdictLabel, feePct, scoutPay,
        };
      };
      ['#dv-game', '#dv-owner', '#dv-robux', '#dv-usd-override', '#dv-session', '#dv-d1', '#dv-d7', '#dv-traffic', '#dv-ads', '#dv-ask', '#dv-fee', '#dv-cut']
        .forEach(s => { const n = $(s); if (n) n.addEventListener('input', calcDiscovery); });
      calcDiscovery();

      $('#dv-copy-handoff').addEventListener('click', e => {
        if (!lastDiscovery) return;
        const d = lastDiscovery;
        const revLine = d.directUsdRaw !== ''
          ? `${money(d.monthlyDevEx)}/mo DevEx USD`
          : `${fmt(d.grossRobux)} gross R$/mo (~${money(d.monthlyDevEx)}/mo DevEx)`;
        const summary = [
          `**RUSHED Deal Handoff — ${d.gameName}**`,
          `• **Ownership:** ${d.ownerLabel}`,
          `• **Monthly Revenue (30–90d):** ${revLine}`,
          `• **Retention & Stats:** ${d.sessionMin}m avg session · D1 ${d.d1}% · D7 ${d.d7}% (${d.retTier})`,
          `• **Current Ad Spend & Traffic:** ${money(d.adSpend)}/mo (${d.trafficLabel}) → **Net Profit: ${money(d.netProfit)}/mo**`,
          `• **Dev's Ballpark Price:** ${d.ask > 0 ? money(d.ask) : 'Not given yet'}`,
          ``,
          `**Valuation Check:** ${d.verdictLabel}${d.netProfit > 0 ? ` · Fair Range: ${money(d.fairLow)}–${money(d.fairHigh)}` : ''}${d.impliedMult != null ? ` · Implied Payback: ${d.impliedMult.toFixed(1)} mo` : ''} · Est. Scout Fee (${d.feePct}%): ${money(d.scoutPay)}`,
        ].join('\n');
        copyWithFeedback(summary, e.currentTarget, 'Copy founder handoff summary');
      });

      $('#dv-open-script').addEventListener('click', () => {
        const g = $('#dv-game').value.trim();
        if (g) $('#sc-game').value = g;
        activeScriptCat = 'all';
        $$('#sc-cat-chips button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scCat === 'all')));
        activeScriptId = 'discovery_questions';
        scriptDirty = false;
        setToolTab('scripts');
        renderScriptList();
        paintActiveScript();
      });

      $('#dv-reset').addEventListener('click', () => {
        $('#dv-game').value = '';
        $('#dv-owner').value = 'sole';
        $('#dv-robux').value = '600000';
        $('#dv-usd-override').value = '';
        $('#dv-session').value = '11';
        $('#dv-d1').value = '16';
        $('#dv-d7').value = '5';
        $('#dv-traffic').value = 'organic';
        $('#dv-ads').value = '150';
        $('#dv-ask').value = '6500';
        $('#dv-fee').value = '10';
        $('#dv-cut').value = '30';
        calcDiscovery();
      });

      // 2. Scripts, Applications & Playbook Library
      const CAT_LABELS = {
        discovery: 'Discovery & Closing',
        outreach: 'Cold Outreach',
        applications: 'Applications & Onboarding',
        negotiation: 'Negotiation & Pass',
      };
      const SCRIPTS = [
        {
          id: 'discovery_questions',
          cat: 'discovery',
          mode: 'dev',
          title: '3. Discovery Questions (Once a Dev Replies)',
          when: 'Use once a developer says "Sure, what are you offering?" — gather these 5 details before handing the deal over to Founders.',
          build: v => `Awesome! To help our team put together a fair and accurate valuation for ${v.game}, could you share a few quick details?\n\nOwnership: Are you the sole owner, or are there rev-share partners/investors involved?\n\nMonthly Revenue: Roughly what has the game generated in Robux/DevEx over the last 30–90 days?\n\nRetention & Stats: What are your average session time and D1/D7 retention looking like?\n\nCurrent Ad Spend: Are you actively running sponsors/ads right now, or is the current player base mostly organic?\n\nBallpark Price: Do you have a rough number in mind that you’d be happy walking away with?`,
        },
        {
          id: 'app_welcome',
          cat: 'applications',
          mode: 'app',
          title: '⚡ Welcome to Rushed! (Scout Application)',
          when: 'Send to new scout applicants in Discord tickets or DMs to explain commissions, criteria, and confirm they are ready to follow the playbook.',
          build: v => `# ⚡ Welcome to Rushed!\nThanks for your interest in scouting for **Rushed**! You are one step away from partnering directly with our acquisition team to help us discover, fund, and scale the next big Roblox hits.\n\nBefore we get you started, here is everything you need to know to succeed with us:\n\n## 🔍 What is a Rushed Scout?\nAs a Scout, your job is to hunt down high-potential, undervalued, or fast-growing games, connect with the owners to gather key metrics, and bring those opportunities directly to us. When **Rushed** acquires or partners with a game you bring to the table, you earn a direct commission based on the final deal size (e.g., a ${v.appFee} finder's fee on a ${v.appDeal} deal = **${v.appPayout} straight to your pocket**—zero hidden cuts).\n\n## 🔑 The Keys to Closing Your First Deal:\nScouting isn't a passive side hustle—if you lock in and treat this like a real pipeline, you can close major payouts fast. Our top scouts master three things:\n- **📘 Follow the Playbook:** Reading and strictly following our scouting criteria is non-negotiable. It breaks down the exact genres, CCU thresholds, and retention metrics we look for. **(Full criteria & guides unlock in the server once you confirm below!)**\n- **⚡ Consistency is King:** The scouts making consistent payouts aren't getting lucky once—they check emerging charts, Discords, and dev forums daily.\n- **⏱️ Speed Wins:** Good games get bought fast. The quicker you spot a rising game and get a warm intro to the dev, the higher your close rate.\n\n## 🌟 Why Scout for Rushed?\n- **Direct Buyer (No Middlemen):** You aren't pitching to a random agency hoping they know a buyer—you are bringing deals straight to **Rushed** (<https://rushedstudio.xyz/>). Fast decisions, fast payouts.\n- **Beginner Friendly:** New to scouting? We give you the exact outreach scripts, valuation sheets, and checklists you need to look like a pro.\n- **Total Flexibility:** Hunt on your own schedule, at your own pace, from anywhere.\n\n## 🎯 What We’re Currently Buying:\n- **${v.appGenres}**\n- **Active CCU:** ${v.appCcu}\n- **Revenue / Potential:** ${v.appRev}\n\n## 📩 Ready to Lock In?\nReply to this message confirming you've read everything and are ready to follow the playbook, and we’ll unlock your Scout roles and onboarding materials!`,
        },
        {
          id: 'app_accepted',
          cat: 'applications',
          mode: 'app',
          title: 'Scout Application Accepted (Roles Unlocked)',
          when: 'Send right after an applicant confirms they read the Welcome message and you unlock their Learning / Scout role.',
          build: v => `Awesome — welcome to the **Rushed** scouting team! ⚡\n\nYour roles are now unlocked. Here’s how to get moving fast:\n1. Sign into the **Rushed Scouting Dashboard**: <https://rushedstudio.xyz/dashboard/> and link your Discord.\n2. Complete the quick **Scout Academy** modules + drill (takes ~10 mins) and check **Auto-Finder** for live takeover targets.\n3. Use the **Scout Tools** tab for Outreach & Discovery scripts and the Valuation Calculator before bringing deals to Founders.\n\nLet us know in tickets if you have any questions — let’s close your first deal!`,
        },
        {
          id: 'app_clarify',
          cat: 'applications',
          mode: 'app',
          title: 'Scout Application — Quick Follow-Up Questions',
          when: 'Use when an applicant sends a very short message or needs a quick screening check before onboarding.',
          build: v => `Hey! Thanks for applying to scout for **Rushed** ⚡\n\nBefore we unlock your roles, could you quickly share:\n1. Your **Roblox username** and **timezone**\n2. Roughly how many hours/week you plan to hunt for games\n3. Have you scouted or worked around Roblox games before? (Totally fine if you're brand new — we have full training!)\n\nOnce you reply, we'll get you set up right away.`,
        },
        {
          id: 'outreach_warm',
          cat: 'outreach',
          mode: 'dev',
          title: '1. Cold Outreach — Warm & Direct (Recommended)',
          when: 'Best all-around first DM to a solo dev or group owner whose game matches RUSHED acquisition criteria.',
          build: v => `Hey ${v.dev}! I've been playing ${v.game} and really liked ${v.hook}.\n\nI scout Roblox acquisitions for **RUSHED** (<https://rushedstudio.xyz/>) — we acquire and invest in original games to scale them with regular updates, thumbnails, and ads. Would you ever be open to a quick chat about a potential acquisition or partnership?`,
        },
        {
          id: 'outreach_casual',
          cat: 'outreach',
          mode: 'dev',
          title: '1b. Cold Outreach — Casual Dev-to-Dev',
          when: 'Use for indie/younger devs who respond better to a relaxed, zero-pressure DM.',
          build: v => `Hey ${v.dev}, awesome work on ${v.game} — ${v.hook} stood out right away.\n\nI'm with RUSHED and we're actively buying and partnering on promising Roblox games right now. No pressure at all, just wanted to ask if you'd ever consider selling or partnering on it?`,
        },
        {
          id: 'outreach_stale',
          cat: 'outreach',
          mode: 'dev',
          title: '1c. Re-Engagement (Inactive / Stale Game)',
          when: 'Use when a game still holds players organically but hasn’t been updated in 60+ days.',
          build: v => `Hey ${v.dev}! Saw ${v.game} is still holding a solid player base even without recent updates — ${v.hook} clearly has great staying power.\n\nIf you've moved on to other projects or don't have time to keep updating it, my team at **RUSHED** acquires strong games like this so they keep growing while giving the creator a clean payout. Would you be open to hearing an offer?`,
        },
        {
          id: 'outreach_followup',
          cat: 'outreach',
          mode: 'dev',
          title: '2. Polite Follow-Up (No Reply After 3–5 Days)',
          when: 'Send once 3–5 days after your first DM if the developer hasn’t answered yet.',
          build: v => `Hey ${v.dev}, just floating this back up in case my last message got buried! Still really love what you built with ${v.game} — let me know if you're ever open to a quick chat with the RUSHED team.`,
        },
        {
          id: 'founder_handoff',
          cat: 'discovery',
          mode: 'dev',
          title: '4. Founder Deal Handoff Brief (Internal)',
          when: 'Fill in after the developer answers the 5 Discovery Questions and paste directly to Founders (or generate automatically in the Discovery & Valuation Calculator!).',
          build: v => `**RUSHED Deal Handoff — ${v.game}**\n• **Developer:** ${v.dev}\n• **Ownership:** [Sole owner / Rev-share / Investors]\n• **Monthly Revenue (30–90d):** [Robux / DevEx USD]\n• **Retention & Stats:** [Session time · D1% · D7%]\n• **Current Ad Spend:** [$ / Organic vs Paid]\n• **Ballpark Asking Price:** [$]\n• **Why it stands out:** ${v.hook}`,
        },
        {
          id: 'intro_founders',
          cat: 'discovery',
          mode: 'dev',
          title: '5. Warm Intro to Founders (Closing Handoff)',
          when: 'Send to the developer once Founders approve the numbers and are ready to make an official offer.',
          build: v => `Thanks so much for sharing all of that, ${v.dev}! The numbers on ${v.game} look really interesting and our founders would love to put together a proper offer for you.\n\nI'm going to connect you directly with our Founders (**FatalQuackers** & **SHARKDEV_ALT2**) so they can go over valuation, timeline, and terms with you directly. Does Discord work best for a quick chat or group DM?`,
        },
        {
          id: 'neg_counter',
          cat: 'negotiation',
          mode: 'dev',
          title: 'Soft Counter (Ballpark Price Too High)',
          when: 'Use when a developer quotes an asking price well above fair monthly multiple, without killing the conversation.',
          build: v => `Appreciate you being upfront about your number, ${v.dev}! We really like ${v.game} and ${v.hook}.\n\nBased on recent monthly DevEx and retention benchmarks, our team would typically need to be closer to [Fair Range] for an all-cash buyout — though if you're set on a higher upside, we could also explore a structured buyout or rev-share + growth budget so you earn more as we scale it. Would either of those be worth exploring?`,
        },
        {
          id: 'neg_revshare',
          cat: 'negotiation',
          mode: 'dev',
          title: 'Rev-Share / Growth Partnership Pitch',
          when: 'Use when a dev says "I don’t want to sell 100%, I just need funding/ads/updates."',
          build: v => `Totally understand wanting to stay involved with ${v.game}, ${v.dev} — you built something great with ${v.hook}.\n\nAside from full acquisitions, **RUSHED** also does growth partnerships where we fund sponsors/ads, thumbnails, monetization, and update support in exchange for a fair rev-share split. Want me to get a quick partnership outline from our founders?`,
        },
        {
          id: 'neg_pass',
          cat: 'negotiation',
          mode: 'dev',
          title: 'Polite Pass (Keep the Door Open)',
          when: 'Use when metrics, ownership, or price don’t fit right now — keeps our studio reputation top-tier for future games.',
          build: v => `Thanks for taking the time to share the details on ${v.game}, ${v.dev}! After reviewing with our team, it's slightly outside the exact range we're acquiring right now so we'll have to pass for the moment.\n\nSeriously respect what you built though — if metrics climb or you ever launch a new project you want funding or a buyer for, definitely reach back out anytime!`,
        },
      ];

      const getScriptVars = () => ({
        dev: $('#sc-dev').value.trim() || '[Developer]',
        game: $('#sc-game').value.trim() || '[Game Name]',
        hook: $('#sc-hook').value.trim() || 'the core loop and retention',
        appFee: $('#sc-app-fee').value.trim() || '[10%]',
        appDeal: $('#sc-app-deal').value.trim() || '[$5,000]',
        appPayout: $('#sc-app-payout').value.trim() || '$[500]',
        appCcu: $('#sc-app-ccu').value.trim() || '[e.g., 50 – 1,500+ concurrent players]',
        appGenres: $('#sc-app-genres').value.trim() || '[Genre 1, e.g., Simulators / Tycoons / RNG / Horror]',
        appRev: $('#sc-app-rev').value.trim() || '[e.g., Games making $500+/mo OR high-retention games that just need better monetization/ads]',
      });

      const getFilteredScripts = (q = '') => {
        const needle = q.trim().toLowerCase();
        return SCRIPTS.filter(s => {
          if (activeScriptCat !== 'all' && s.cat !== activeScriptCat) return false;
          if (!needle) return true;
          const hay = `${s.title} ${s.when} ${CAT_LABELS[s.cat]} ${s.build(getScriptVars())}`.toLowerCase();
          return hay.includes(needle);
        });
      };

      const paintActiveScript = () => {
        const s = SCRIPTS.find(x => x.id === activeScriptId) || SCRIPTS[0];
        if (!s) return;
        $('#sc-active-cat').textContent = CAT_LABELS[s.cat] || s.cat;
        $('#sc-active-title').textContent = s.title;
        $('#sc-active-when').textContent = s.when;
        $('#sc-vars-dev').hidden = s.mode !== 'dev';
        $('#sc-vars-app').hidden = s.mode !== 'app';
        if (!scriptDirty) $('#sc-out').value = s.build(getScriptVars());
      };

      const renderScriptList = (q = '') => {
        const filtered = getFilteredScripts(q);
        $('#sc-count').textContent = `${filtered.length} of ${SCRIPTS.length} templates`;
        if (filtered.length && !filtered.some(s => s.id === activeScriptId)) {
          activeScriptId = filtered[0].id;
          scriptDirty = false;
        }
        $('#sc-list').replaceChildren(...(filtered.length
          ? filtered.map(s => el('button', {
              type: 'button',
              role: 'option',
              class: `script-item${s.id === activeScriptId ? ' active' : ''}`,
              'aria-selected': String(s.id === activeScriptId),
              onclick: () => {
                activeScriptId = s.id;
                scriptDirty = false;
                renderScriptList(searchInput.value);
                paintActiveScript();
              },
            },
            el('div', { class: 'script-item-head' },
              el('span', { class: 'script-cat' }, CAT_LABELS[s.cat] || s.cat)),
            el('b', {}, s.title),
            el('small', {}, s.when)))
          : [el('p', { class: 'empty' }, 'No scripts match that filter.')]));
        paintActiveScript();
        return filtered.length;
      };

      $$('#sc-cat-chips button').forEach(btn => btn.addEventListener('click', () => {
        activeScriptCat = btn.dataset.scCat;
        $$('#sc-cat-chips button').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        renderScriptList(searchInput.value);
      }));

      ['#sc-dev', '#sc-game', '#sc-hook', '#sc-app-fee', '#sc-app-deal', '#sc-app-payout', '#sc-app-ccu', '#sc-app-genres', '#sc-app-rev']
        .forEach(s => { const n = $(s); if (n) n.addEventListener('input', () => { scriptDirty = false; paintActiveScript(); }); });
      $('#sc-out').addEventListener('input', () => { scriptDirty = true; });
      $('#sc-reset-text').addEventListener('click', () => { scriptDirty = false; paintActiveScript(); });
      ['#sc-copy', '#sc-copy-2'].forEach(sel => {
        $(sel).addEventListener('click', e => copyWithFeedback($('#sc-out').value, e.currentTarget, 'Copy message'));
      });
      renderScriptList();

      // 3. Efficiency & Takeover Score Calculator
      const calcTakeoverTool = () => {
        const playing = Math.max(0, Number($('#tc-ccu').value) || 0);
        const visits = Math.max(0, Number($('#tc-visits').value) || 0);
        const likesPct = Math.max(0, Math.min(100, Number($('#tc-likes').value) || 0));
        const staleDays = Math.max(0, Number($('#tc-stale').value) || 0);
        const growth_7d = Number($('#tc-growth').value) || 0;
        const creator_type = $('#tc-creator').value;
        const fake = {
          playing, visits,
          up_votes: likesPct, down_votes: 100 - likesPct,
          updated: new Date(Date.now() - staleDays * 86400e3).toISOString(),
          creator_type, growth_7d,
        };
        const res = takeover(fake);
        $('#tc-score').textContent = res.score;
        $('#tc-score').style.color = res.score >= 70 ? 'var(--green)' : res.score >= 50 ? 'var(--purple)' : '';
        $('#tc-eff').textContent = res.e != null ? res.e.toFixed(2) : '—';
        $('#tc-verdict').textContent = res.e != null ? verdict(res.e) : 'Enter visits > 0';
        $('#tc-size').textContent = playing >= 50 && playing <= 5000 ? 'Sweet spot' : playing >= 20 && playing <= 15000 ? 'Borderline' : playing < 20 ? 'Too small' : 'Very large';
        $('#tc-why').replaceChildren(...(res.why.length ? res.why.map(w => el('li', {}, w)) : [el('li', {}, 'Adjust stats above to see takeover signals')]));
      };
      ['#tc-ccu', '#tc-visits', '#tc-likes', '#tc-stale', '#tc-growth', '#tc-creator'].forEach(s => $(s).addEventListener('input', calcTakeoverTool));
      calcTakeoverTool();

      // 4. Quick Roblox Lookup
      $('#tool-lookup-form').addEventListener('submit', e => {
        e.preventDefault();
        const raw = $('#tl-input').value.trim(), note = $('#tl-note'), out = $('#tl-result');
        const id = placeId(raw);
        if (!id) return say(note, 'Paste a valid Roblox game link (roblox.com/games/…) or numeric Place ID.', true);
        busy($('button[type=submit]', e.currentTarget), async () => {
          say(note, 'Looking up game on Roblox…');
          out.hidden = true;
          for (let i = 0; i < 12; i++) {
            const { data, error } = await sb.rpc('roblox_lookup', { place: Number(id) });
            if (error) return say(note, friendly(error), true);
            if (data && data.last_synced) {
              const t = takeover(data);
              const dupe = games.find(g => placeId(g.link) === String(data.place_id) || (g.universe_id && Number(g.universe_id) === Number(data.universe_id)));
              say(note, dupe ? `Already on the dashboard (${STATUS[dupe.status]} · sent by ${byName(dupe)}).` : 'Fresh game — not on the dashboard yet');
              out.hidden = false;
              out.replaceChildren(
                el('div', { class: 'sug' },
                  data.thumb_url && /^https:\/\//.test(data.thumb_url)
                    ? el('a', { class: 'sug-thumb', href: `https://www.roblox.com/games/${data.place_id}`, target: '_blank', rel: 'noopener noreferrer' },
                        el('img', { src: data.thumb_url, alt: data.name || '' }),
                        el('span', { class: `score ${t.score >= 70 ? 'hot' : t.score >= 50 ? 'warm' : ''}` }, t.score))
                    : '',
                  el('div', { class: 'sug-top' },
                    data.thumb_url ? '' : el('span', { class: `score ${t.score >= 70 ? 'hot' : t.score >= 50 ? 'warm' : ''}` }, t.score),
                    el('div', { class: 'sug-title' },
                      el('a', { href: `https://www.roblox.com/games/${data.place_id}`, target: '_blank', rel: 'noopener noreferrer' }, data.name || 'Untitled'),
                      el('small', {}, `${data.subgenre || data.genre || 'Other'} · by ${data.creator_name || 'Unknown'} (${data.creator_type || 'User'})`))),
                  el('div', { class: 'sug-stats' },
                    el('span', {}, el('small', {}, 'CCU'), el('b', {}, fmt(data.playing))),
                    el('span', {}, el('small', {}, 'Visits'), el('b', {}, fmt(data.visits))),
                    el('span', {}, el('small', {}, 'Efficiency'), el('b', {}, t.e != null ? t.e.toFixed(2) : '—')),
                    el('span', {}, el('small', {}, 'Likes'), el('b', {}, likeText(data))),
                    el('span', {}, el('small', {}, 'Updated'), el('b', {}, sinceText(t.days))),
                    el('span', {}, el('small', {}, 'Takeover'), el('b', {}, `${t.score}/100`))),
                  t.why.length ? el('ul', { class: 'why' }, t.why.map(w => el('li', {}, w))) : '',
                  el('div', { class: 'row-btns' },
                    isScout()
                      ? el('button', { type: 'button', class: 'btn btn-red btn-sm', onclick: () => {
                          sf.link.value = `https://www.roblox.com/games/${data.place_id}`;
                          sf.name.value = (data.name || '').slice(0, 120);
                          const gName = data.subgenre || data.genre || 'Other'; addGenre(gName); sf.genre.value = gName;
                          sf.ccu.value = data.playing ?? ''; sf.visits.value = data.visits ?? ''; sf.universe_id.value = data.universe_id || '';
                          liveEff(); location.hash = '#submit'; toast('Loaded into Submit a Game!');
                        } }, 'Use in a submission')
                      : el('button', { type: 'button', class: 'btn btn-discord btn-sm', onclick: () => startTrialFromSuggestion(data, t) }, 'Use in trial dossier'),
                    el('a', { class: 'btn btn-ghost btn-sm', href: cxUrl(data.universe_id, data.name), target: '_blank', rel: 'noopener noreferrer' }, 'Open on Creator Exchange')))
              );
              return;
            }
            await new Promise(r => setTimeout(r, 1500));
          }
          say(note, 'Roblox was slow to respond — try pressing Look Up again in a few seconds.', true);
        });
      });

      // 5. DevEx & Revenue Estimator
      const calcDevEx = () => {
        const gross = Math.max(0, Number($('#td-robux').value) || 0);
        const cut = Math.max(0, Math.min(90, Number($('#td-cut').value) || 0));
        const net = gross * (1 - cut / 100);
        const usd = net * 0.0035;
        const yr = usd * 12;
        $('#td-net').textContent = fmt(net) + ' R$';
        $('#td-usd').textContent = money(usd);
        $('#td-yr').textContent = money(yr);
      };
      ['#td-robux', '#td-cut'].forEach(s => $(s).addEventListener('input', calcDevEx));
      calcDevEx();

      // 6. Creator Exchange Quick Research
      const cxForm = $('#tool-cx-form');
      if (cxForm) cxForm.addEventListener('submit', e => {
        e.preventDefault();
        const q = $('#tcx-q').value.trim();
        if (!q) return;
        window.open(`https://creatorexchange.io/search?search=${encodeURIComponent(q)}`, '_blank', 'noopener,noreferrer');
      });

      // 7. Discord Bot Commands Reference (filterable via tools search)
      const cmds = [
        ['/game <link or Place ID>', 'Live Roblox stats, Efficiency Factor, likes, update age & dashboard dupe check'],
        ['/group <link or Group ID>', 'Group member count, Rank-255 owner profile, shout & public links'],
        ['/groupgames <link or Group ID>', 'All public games owned by a Roblox group ranked by CCU & Efficiency'],
        ['/socials <user, profile or game link>', 'Finds public Discord, X/Twitter, YouTube links & owned groups'],
        ['/track <link or Place ID>', 'Tracks a game and posts alerts for updates and major CCU swings'],
        ['/tracked', 'Shows every tracked game with live CCU delta and peak CCU'],
        ['/untrack <link, ID, or name>', 'Stops tracking a Roblox game'],
        ['/sync', 'Syncs your RUSHED Discord server role to your dashboard account immediately'],
        ['/link <code>', 'Links your Discord account using a one-time code from My Account'],
        ['/dashboard', 'Checks your linked dashboard role & gives a direct dashboard link'],
      ];
      const renderCmds = (q = '') => {
        const needle = q.trim().toLowerCase();
        const filtered = needle
          ? cmds.filter(([c, d]) => `${c} ${d}`.toLowerCase().includes(needle))
          : cmds;
        $('#tool-cmds').replaceChildren(...filtered.map(([cmd, desc]) =>
          el('div', { class: 'cmd-item' },
            el('code', {}, cmd),
            el('span', {}, desc),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: e => copyWithFeedback(cmd.split(' ')[0], e.currentTarget, 'Copy') }, 'Copy'))));
        return filtered.length;
      };
      renderCmds();

      // 8. Sub-tab switching & global Scout Tools search
      const applyToolsView = () => {
        const q = searchInput.value.trim();
        const needle = q.toLowerCase();
        searchClear.hidden = !q;

        if (!needle) {
          renderScriptList('');
          renderCmds('');
          searchStatus.hidden = true;
          searchEmpty.hidden = true;
          $$('[data-tool-card]').forEach(c => { c.hidden = false; });
          $$('[data-tool-panel]').forEach(p => {
            p.hidden = activeToolTab !== 'all' && p.dataset.toolPanel !== activeToolTab;
          });
          return;
        }

        // Global search across all tools, scripts, and bot commands
        if (activeScriptCat !== 'all') {
          activeScriptCat = 'all';
          $$('#sc-cat-chips button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scCat === 'all')));
        }
        const matchedScripts = renderScriptList(needle);
        const matchedCmds = renderCmds(needle);
        let visibleCards = 0;

        $$('[data-tool-panel]').forEach(panel => {
          let panelHits = 0;
          $$('[data-tool-card]', panel).forEach(card => {
            let match = false;
            if (card.id === 'tool-scripts-box') match = matchedScripts > 0;
            else if (card.id === 'tool-cmds-box') match = matchedCmds > 0;
            else {
              const hay = `${card.dataset.keywords || ''} ${card.textContent || ''}`.toLowerCase();
              match = hay.includes(needle);
            }
            card.hidden = !match;
            if (match) { panelHits++; visibleCards++; }
          });
          panel.hidden = panelHits === 0;
        });

        searchEmpty.hidden = visibleCards > 0;
        searchStatus.hidden = false;
        searchStatus.textContent = visibleCards
          ? `Showing ${visibleCards} matching ${visibleCards === 1 ? 'section' : 'sections'} for “${q}” across all Scout Tools`
          : `No results for “${q}”`;
      };

      const setToolTab = tab => {
        activeToolTab = tab;
        $$('#tools-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.toolTab === tab)));
        if (searchInput.value) searchInput.value = '';
        applyToolsView();
      };

      $$('#tools-tabs button').forEach(btn => btn.addEventListener('click', () => setToolTab(btn.dataset.toolTab)));
      searchInput.addEventListener('input', applyToolsView);
      searchClear.addEventListener('click', () => { searchInput.value = ''; applyToolsView(); searchInput.focus(); });
      applyToolsView();
    }

    const approved = () => games.filter(g => g.status === 'approved');
    const thumbOf = g => {
      const match = rbx.find(r => (g.universe_id && Number(r.universe_id) === Number(g.universe_id)) || String(r.place_id) === placeId(g.link));
      const u = match && (match.icon_url || match.thumb_url);
      return u && /^https:\/\//.test(u) ? u : null;
    };
    const gamePic = g => { const u = thumbOf(g); return u ? el('img', { class: 'mini-thumb', src: u, alt: '', loading: 'lazy' }) : el('span', { class: 'mini-thumb mini-none', 'aria-hidden': 'true' }, (g.name.match(/[a-z0-9]/i) || ['?'])[0].toUpperCase()); };
    const openBtn = (g, cls = 'name') => el('button', { type: 'button', class: cls, onclick: () => openGame(g.id) }, g.name);
    const feedRow = a => el('li', {}, el('b', {}, nameOf(a.who)), ' ', a.text, el('time', { datetime: a.at, title: new Date(a.at).toLocaleString() }, ago(a.at)));

    function renderOverview() {
      const gems = approved();
      $('#st-gems').textContent = gems.length;
      $('#st-eff').textContent = gems.length ? (gems.reduce((t, g) => t + eff(g), 0) / gems.length).toFixed(1) : '—';
      if (isLearning()) {
        $('#st-pending-label').textContent = 'Courses passed';
        const done = COURSES.filter(c => trainingProg.some(p => p.user_id === me.id && p.module_id === c.id && p.completed)).length;
        $('#st-pending').textContent = `${done}/${COURSES.length}`;
      } else {
        $('#st-pending-label').textContent = isStaff() ? 'Waiting for review' : 'Your waiting games';
        $('#st-pending').textContent = games.filter(g => g.status === 'pending' && (isStaff() || g.submitted_by === me.id)).length;
      }
      $('#st-deals').textContent = games.filter(g => g.contact_status === 'deal').length;
      const top = [...gems].sort((a, b) => eff(b) - eff(a)).slice(0, 8);
      $('#ov-top').replaceChildren(...top.map(g => el('li', {}, gamePic(g), el('div', { class: 'who' }, openBtn(g), el('small', {}, `${g.genre}, ${fmt(g.ccu)} playing, ${fmt(g.visits)} visits`)), el('span', { class: 'num' }, eff(g).toFixed(1)))));
      $('#ov-top-empty').hidden = top.length > 0;
      const grow = gems.map(g => [g, growth(g)]).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]).slice(0, 6);
      $('#ov-growth').replaceChildren(...grow.map(([g, v]) => el('li', {}, gamePic(g), el('div', { class: 'who' }, openBtn(g), el('small', {}, fmt(g.ccu) + ' playing')), el('span', { class: 'num' }, growthEl(v)))));
      $('#ov-growth-empty').hidden = grow.length > 0;
      $('#ov-targets').hidden = !gems.length && !watch.size;
      const known = new Set(games.map(g => Number(g.universe_id)).filter(Boolean)), knownPlace = new Set(games.map(g => placeId(g.link)).filter(Boolean));
      const finds = rbx.filter(r => !r.dismissed_at && r.playing >= 30 && !known.has(Number(r.universe_id)) && !knownPlace.has(String(r.place_id)))
        .map(r => ({ r, t: takeover(r) })).sort((a, b) => b.t.score - a.t.score).slice(0, 4);
      $('#ov-finds-wrap').hidden = !finds.length;
      $('#ov-finds').replaceChildren(...finds.map(({ r, t }) => {
        const pic = [r.thumb_url, r.icon_url].find(u => /^https:\/\//.test(u || '')), href = `https://www.roblox.com/games/${r.place_id}`;
        return el('article', { class: 'find' },
          el('a', { class: 'find-pic', href, target: '_blank', rel: 'noopener noreferrer', tabindex: '-1', 'aria-hidden': 'true' }, pic ? el('img', { src: pic, alt: '', loading: 'lazy' }) : ''),
          el('div', { class: 'find-body' },
            el('h3', {}, el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, r.name || 'Untitled')),
            el('p', {}, el('span', {}, el('b', {}, fmt(r.playing)), ' playing'), el('span', {}, el('b', {}, fmt(r.visits)), ' visits')),
            el('p', { class: 'find-score' }, 'Takeover score', el('b', {}, t.score))));
      }));
      const watched = games.filter(g => watch.has(g.id));
      $('#ov-watch').replaceChildren(...watched.map(g => el('li', {}, gamePic(g), openBtn(g), pill(g.status, STATUS[g.status]), starBtn(g))));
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
      const r = robloxUrl(g.link); if (r) links.push(el('a', { href: r, target: '_blank', rel: 'noopener noreferrer' }, 'Roblox'));
      links.push(el('a', { href: cxUrl(g.universe_id, g.name), target: '_blank', rel: 'noopener noreferrer', title: 'Open on Creator Exchange' }, 'CX'));
      const d = safeUrl(g.discord_url, DISCORD_HOSTS); if (d) links.push(el('a', { href: d, target: '_blank', rel: 'noopener noreferrer' }, 'Discord'));
      const x = safeUrl(g.x_url, X_HOSTS); if (x) links.push(el('a', { href: x, target: '_blank', rel: 'noopener noreferrer' }, 'X'));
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
      $('#gems-rows').replaceChildren(...list.map(g => {
        return el('div', { class: 'tr', role: 'row' },
          el('span', { class: 'g-name', role: 'cell' },
            el('div', { class: 'g-row-head' },
              gamePic(g),
              el('div', { class: 'g-name' }, openBtn(g, ''), el('small', { class: 'hint' }, `by ${byName(g)}${g.rating ? ' · ' + stars(g.rating) : ''}`))),
            socials(g)),
          el('span', { role: 'cell', 'data-label': 'Genre' }, g.genre),
          el('span', { role: 'cell', 'data-label': 'CCU' }, fmt(g.ccu)),
          el('span', { role: 'cell', 'data-label': 'Visits' }, fmt(g.visits)),
          el('span', { role: 'cell', class: 'eff', 'data-label': 'Efficiency' }, eff(g).toFixed(1), el('i', { style: `--w:${Math.max(6, (eff(g) / best) * 100).toFixed(0)}%`, 'aria-hidden': 'true' })),
          el('span', { role: 'cell', 'data-label': 'Growth 7d' }, growthEl(growth(g))),
          el('span', { role: 'cell', 'data-label': 'Outreach' }, pill(g.contact_status, CONTACT[g.contact_status])),
          el('span', { role: 'cell', class: 'actions' }, starBtn(g), el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => openGame(g.id) }, 'Open')));
      }));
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
      $('#suggest').replaceChildren(...list.slice(0, 120).map(({ r, t }) => {
        const bannerUrl = (r.thumb_url && /^https:\/\//.test(r.thumb_url)) ? r.thumb_url : ((r.icon_url && /^https:\/\//.test(r.icon_url)) ? r.icon_url : null);
        const hasThumb = !!bannerUrl;
        const hasIcon = !!(r.icon_url && /^https:\/\//.test(r.icon_url));
        const scoreCls = t.score >= 70 ? 'hot' : t.score >= 50 ? 'warm' : '';
        const scoreBadge = el('span', { class: `score ${scoreCls}`, title: 'Takeover score out of 100' }, t.score);
        return el('article', { class: 'sug' },
          hasThumb ? el('a', { class: 'sug-thumb', href: `https://www.roblox.com/games/${r.place_id}`, target: '_blank', rel: 'noopener noreferrer' },
            el('img', { src: bannerUrl, alt: r.name || 'Roblox game thumbnail', loading: 'lazy', onerror: e => { e.currentTarget.style.display = 'none'; } }),
            scoreBadge) : '',
          el('div', { class: 'sug-top' },
            hasIcon
              ? el('a', { class: 'sug-logo', href: `https://www.roblox.com/games/${r.place_id}`, target: '_blank', rel: 'noopener noreferrer' },
                  el('img', { src: r.icon_url, alt: r.name || 'Game logo', loading: 'lazy', onerror: e => { e.currentTarget.style.display = 'none'; } }))
              : (hasThumb ? '' : scoreBadge),
            el('div', { class: 'sug-title' },
              el('a', { href: `https://www.roblox.com/games/${r.place_id}`, target: '_blank', rel: 'noopener noreferrer' }, r.name || 'Untitled'),
              el('small', {},
                hasIcon && !hasThumb ? el('span', { class: `score-chip ${scoreCls}` }, `Score ${t.score}`) : '',
                hasIcon && !hasThumb ? ' · ' : '',
                [r.subgenre || r.genre, r.creator_name ? `by ${r.creator_name}${r.creator_type === 'Group' ? ' (group)' : ''}` : ''].filter(Boolean).join(' · ')))),
          el('div', { class: 'sug-stats' },
            el('span', {}, el('small', {}, 'CCU'), el('b', {}, fmt(r.playing))),
            el('span', {}, el('small', {}, 'Visits'), el('b', {}, fmt(r.visits))),
            el('span', {}, el('small', {}, 'Efficiency'), el('b', {}, t.e != null ? t.e.toFixed(1) : '—')),
            el('span', {}, el('small', {}, 'Likes'), el('b', {}, likeText(r))),
            el('span', {}, el('small', {}, 'Updated'), el('b', {}, sinceText(t.days))),
            el('span', {}, el('small', {}, 'Growth 7d'), growthEl(r.growth_7d == null ? null : Number(r.growth_7d)))),
          t.why.length ? el('ul', { class: 'why' }, t.why.map(w => el('li', {}, w))) : '',
          el('div', { class: 'row-btns' },
            ...(isScout()
              ? [
                  el('button', { type: 'button', class: 'btn btn-red btn-sm', onclick: e => busy(e.currentTarget, () => addSuggestion(r, t)) }, isStaff() ? 'Add to review' : 'Submit'),
                  el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: e => busy(e.currentTarget, () => run(sb.rpc('roblox_dismiss', { uid: r.universe_id, hide: !r.dismissed_at }), r.dismissed_at ? 'Back in suggestions.' : 'Hidden for everyone.')) }, r.dismissed_at ? 'Unhide' : 'Hide'),
                ]
              : [
                  el('button', { type: 'button', class: 'btn btn-discord btn-sm', onclick: () => startTrialFromSuggestion(r, t) }, 'Practice in trial'),
                ]),
            el('a', { class: 'btn btn-ghost btn-sm', href: cxUrl(r.universe_id, r.name), target: '_blank', rel: 'noopener noreferrer', title: 'Check analytics & revenue on Creator Exchange' }, 'CX')));
      }));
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

    /* ---------- RUSHED Scout Academy (Interactive 4-Slide Courses, Case-Study Slider, Trials & Staff Grading) ---------- */
    const DRILL_ID = 'drill-case-studies';
    const REQUIRED_TRIALS = 3;
    const COURSES = [
      {
        id: 'eff-factor',
        tag: 'Module 1',
        duration: '~4 min · 3-Q exam',
        title: 'Acquisition Fundamentals & Efficiency Factor',
        summary: 'Why active players (CCU) alone can fool you, and how Efficiency Factor reveals real player retention.',
        explain: 'When RUSHED looks to buy a Roblox game, we don\'t just look at how many players are online right now (CCU). A game with 400 CCU could be a dying 2020 game that already burned through 30 million players — OR it could be an addictive new hit with only 100,000 total visits that players keep coming back to every day. Efficiency Factor separates the two in one formula: (Current CCU ÷ Total Visits) × 1,000.',
        example: 'Compare Game A (400 CCU, 30,000,000 visits → Efficiency 0.013) vs Game B (400 CCU, 100,000 visits → Efficiency 4.00). Both look identical on the surface at 400 CCU, but Game B has 300x stronger retention relative to its lifetime traffic — meaning it has huge room to grow once RUSHED markets and updates it.',
        hasCalculator: true,
        benchmarks: [
          'Under 1.0 → Low / saturated. Most players who tried it didn\'t stick around (usually skip unless a huge recent comeback).',
          '1.0 – 2.0 → Promising. Worth inspecting likes, update age, and monetization.',
          '2.0 – 5.0 → Strong Target Game. High retention relative to total visits.',
          '5.0+ → Outlier standout. Always double-check it isn\'t a 24-hour paid ad spike or botted traffic.'
        ],
        good: [
          '400 CCU with 120K visits (3.33 Efficiency) holding steady for 7+ days.',
          'Organic players returning without heavy front-page sponsors.',
          'Strong Efficiency paired with 85%+ likes.'
        ],
        bad: [
          '400 CCU with 35M visits (0.01 Efficiency) — old, saturated audience.',
          'Judging a game from CCU alone without checking Total Visits.',
          'Pitching a 1-day-old game with 20.0 Efficiency caused purely by a launch sponsor.'
        ],
        quiz: [
          { q: 'A game has 600 CCU and 200,000 total visits. What is its Efficiency Factor?', opts: ['0.30', '3.00', '30.0'], ans: 1, why: '(600 ÷ 200,000) × 1,000 = 3.00, which is a strong candidate.' },
          { q: 'Which game signals stronger retention & takeover upside?', opts: ['400 CCU with 30M visits', '400 CCU with 120K visits'], ans: 1, why: '400 CCU on 120K visits = 3.33 Efficiency vs 0.013 on 30M visits.' },
          { q: 'A brand-new 24-hour-old game has 15.0 Efficiency. What should you do?', opts: ['Verify whether traffic is from temporary ads/TikTok spikes before pitching', 'Assume it is guaranteed gold and skip risk checks'], ans: 0, why: 'Brand-new ad spikes inflate Efficiency temporarily — always check durability.' }
        ]
      },
      {
        id: 'takeover-signals',
        tag: 'Module 2',
        duration: '~5 min · 3-Q exam',
        title: 'Takeover Signal Analysis & Red Flags',
        summary: 'How to spot burned-out owners ready to sell — and instantly filter out IP traps and bots.',
        explain: 'Finding a good game isn\'t enough — the owner also has to be realistically willing to sell at a fair price. On Roblox, the sweetest acquisition targets are games sitting between 50 and 5,000 CCU that STILL pull steady players and 85%+ likes even though the developer hasn\'t pushed an update in 30 to 180+ days. Why? Because it proves players love the core game on its own, AND the creator is often tired, busy with school/work, or ready to cash out.',
        example: 'If a solo developer made a stylized Tycoon 6 months ago, hasn\'t updated it in 90 days, and it STILL holds 450 CCU with 91% likes — that\'s gold. Meanwhile, a 2,000 CCU anime battlegrounds game using copyrighted One Piece / JJK characters is an automatic PASS because one DMCA strike deletes the entire investment overnight.',
        benchmarks: [
          'Acquirable CCU sweet spot: 50 – 5,000 CCU (big enough to prove demand, affordable enough to acquire).',
          'Like ratio: Aim for 85%+ likes. Under 70% means broken mechanics, clickbait, or angry players.',
          'Update gap: 30 – 180+ days without updates while holding steady or growing CCU.',
          'Owner type: Solo developers are usually much faster and cleaner to negotiate with than big multi-owner studios.'
        ],
        good: [
          'Original concept/art with zero copyrighted anime, movie, or brand IP.',
          '85%+ likes + 60+ days without updates + steady organic CCU.',
          'Solo developer or small 2-person group.'
        ],
        bad: [
          'Copyrighted IP (Anime clones, Squid Game, Marvel/Disney/Nintendo) → instant DMCA PASS.',
          'Botted CCU (hundreds of players, almost no favorites, empty servers or default bacon avatars).',
          'Short-lived viral meme trend games that die after 1–2 weeks.'
        ],
        quiz: [
          { q: 'What is RUSHED\'s primary acquirable CCU sweet spot?', opts: ['5–20 CCU', '50–5,000 CCU', '50,000+ CCU'], ans: 1, why: '50–5,000 CCU balances proven demand with realistic acquisition pricing.' },
          { q: 'You find a 1,200 CCU game with 92% likes, but it uses copyrighted anime characters and names. What is the call?', opts: ['SCOUT — high CCU overrides copyright', 'PASS — DMCA / copyright takedown risk'], ans: 1, why: 'Copyrighted IP can be DMCA-deleted overnight, wiping out the entire acquisition.' },
          { q: 'Why does a 90-day update gap paired with steady 400 CCU and 90% likes score high?', opts: ['The core loop retains players organically and the dev may be ready to sell', 'It means Roblox forgot to delete the game'], ans: 0, why: 'Durable organic demand without updates proves product-market fit and owner fatigue.' }
        ]
      },
      {
        id: 'valuation-monetization',
        tag: 'Module 3',
        duration: '~4 min · 3-Q exam',
        title: 'Valuation, Retention & Monetization Upside',
        summary: 'How RUSHED grows a game\'s revenue 3x–5x after buying it — and how to spot untapped upside.',
        explain: 'RUSHED makes acquisitions work by buying games that players LOVE but that haven\'t been properly monetized or updated yet. Think of it like buying a popular neighborhood restaurant that never added delivery or a lunch menu. When you join a candidate game for 5 minutes, check its shop: if it has 800 CCU and 91% likes, yet only sells 2 basic gamepasses, RUSHED can ethically add starter packs, seasonal passes, VIP perks, and weekly updates to multiply revenue.',
        example: 'Game X has 700 CCU, 90% likes, 18-minute average playtime, and only 2 gamepasses (2x Cash & VIP). Game Y has 700 CCU, 61% likes, and already bombards players with 25 pay-to-win popups. Game X has massive growth upside; Game Y is already squeezed dry and losing player trust.',
        benchmarks: [
          'Session length: 12–25+ minute average playtime shows a sticky gameplay loop.',
          'Day-1 retention: 15–25%+ tells Roblox\'s Home algorithm to keep pushing the game for free.',
          'Best genres for live-ops: Simulators, Tycoons, Incremental, Tower Defense, Survival, RPG, and progression games.',
          'DevEx math: Remember Roblox takes a 30% marketplace cut before any Robux can be cashed out via DevEx.'
        ],
        good: [
          'Fun progression loop with very few gamepasses or missing starter packs/live-ops.',
          'High likes (88%+) showing players genuinely enjoy the game.',
          'Clear ideas for weekly updates, new worlds, or rebirth/progression tiers.'
        ],
        bad: [
          'Aggressive pay-to-win cash grabs with <65% likes and 20+ overpriced passes.',
          'Purely social hangout maps with no gameplay loop or natural reason to spend.',
          'Assuming gross Robux sales equal 100% profit (ignoring Roblox\'s 30% fee).'
        ],
        quiz: [
          { q: 'Which game offers higher post-acquisition revenue upside for RUSHED?', opts: ['800 CCU, 91% likes, only 2 basic gamepasses', '800 CCU, 62% likes, already packed with 25 aggressive pay-to-win passes'], ans: 0, why: 'An under-monetized, loved game can be ethically scaled with live-ops and starter packs.' },
          { q: 'Why do high playtime and Day-1 retention matter so much on Roblox?', opts: ['They drive organic Home/Discovery algorithm recommendations and revenue', 'They only affect the game thumbnail'], ans: 0, why: 'Roblox\'s recommendation engine heavily weights session length and repeat play.' },
          { q: 'When estimating developer earnings, what should you remember about Roblox fees?', opts: ['Roblox takes a 30% marketplace cut before DevEx conversion', 'Developers keep 100% of every Robux spent'], ans: 0, why: 'Gross Robux is always higher than net take-home after Roblox\'s 30% cut.' }
        ]
      },
      {
        id: 'dev-osint',
        tag: 'Module 4',
        duration: '~4 min · 3-Q exam',
        title: 'Finding Developers & Contact Verification',
        summary: 'How to trace the real game owner in under 2 minutes using Roblox profiles, groups & our Discord bot.',
        explain: 'Even the best Roblox game in the world is useless if nobody can reach the actual owner. Scouts do fast, clean detective work (OSINT) to find the decision-maker: either the individual User creator, or the Rank-255 Group Holder if the game belongs to a Roblox Group. Never waste time pitching a random Discord moderator who has zero authority to sell the game.',
        example: 'Step-by-step using our RUSHED Discord bot: 1) Run `/game <link>` to check live Efficiency, creator type, and description links. 2) If it\'s a group, run `/group <id>` to find the Group Owner and check group shouts. 3) Run `/socials <owner username or game link>` to pull public Discord, X/Twitter, YouTube, and owned groups automatically!',
        benchmarks: [
          'Check order: Game Description → Linked Discord/X icons → Roblox Group Description & Shout → Owner\'s Roblox Bio → Discord Server Owner.',
          'Always verify the person you found is the actual owner (Rank 255 / creator), not just a scripter or moderator.',
          'Log every verified link you find cleanly inside your submission or Trial Dossier.'
        ],
        good: [
          'Using `/game`, `/group`, `/groupgames`, and `/socials` in Discord to map the owner fast.',
          'Confirming the Discord server owner matches the Roblox creator.',
          'Writing clearly what you checked even if a dev has private socials.'
        ],
        bad: [
          'DMing a random community mod asking to buy the game.',
          'Submitting a game without even checking the creator\'s profile or group.',
          'Spamming a creator on 4 different platforms in one hour.'
        ],
        quiz: [
          { q: 'A game is owned by a Roblox Group. Who is the real decision-maker to locate?', opts: ['Any Discord moderator in their server', 'The Rank-255 Group Owner / Studio Founder'], ans: 1, why: 'Only the actual owner (or confirmed partner with ownership rights) can sell the game.' },
          { q: 'Which RUSHED Discord bot command quickly pulls a Roblox user\'s bio links and owned groups?', opts: ['/socials', '/untrack'], ans: 0, why: '/socials resolves a username, profile URL, or game URL to surface public social links & owned groups.' },
          { q: 'What should you record when submitting a game or trial dossier?', opts: ['Exact verified Discord invite / X handle / owner username (or note what you checked)', 'Leave socials blank without checking'], ans: 0, why: 'Clean contact intel saves the outreach team hours.' }
        ]
      },
      {
        id: 'outreach-protocol',
        tag: 'Module 5',
        duration: '~4 min · 3-Q exam',
        title: 'Outreach Protocol & Deal Etiquette',
        summary: 'How to message creators professionally, avoid double-DMing, and hand off warm leads.',
        explain: 'Developers get spammed by low-effort buyers every day — that\'s why RUSHED wins deals by acting like real professionals. Before messaging any creator (once you\'re a Scout), ALWAYS check Target Games & Dev Outreach so two scouts never message the same developer. Keep your opener short (2–4 sentences), genuine, and tailored to their specific game.',
        example: 'Strong opener: "Hey [Name], I\'ve been playing [Game] — really love the [specific mechanic]. I scout acquisitions for RUSHED and we\'re looking for original games like yours to invest in or acquire. Would you ever be open to a quick chat?" — Short, respectful, zero spam, and never quoting unauthorized dollar amounts!',
        benchmarks: [
          'Opener length: 2–4 clean sentences mentioning something real about their game.',
          'Pricing rule: NEVER invent or quote a purchase price without Owner/Management approval.',
          'Pipeline tracking: Update Outreach status immediately (`Contacted` → `In Talks` → `Deal Closed` / `Declined`).'
        ],
        good: [
          'Checking Target Games & Dev Outreach before sending a DM.',
          'Polite, personalized first message that invites a conversation.',
          'Looping in Management/Owners the moment a dev asks for valuation or offers.'
        ],
        bad: [
          'Two scouts messaging the same creator because nobody checked the dashboard.',
          'Making up fake cash offers or sharing internal RUSHED dashboard scores/screenshots.',
          'Being rude or pushy when a dev says "not interested right now".'
        ],
        quiz: [
          { q: 'Before sending a first message to a developer as a Scout, what must you check?', opts: ['Check Target Games & Dev Outreach to ensure nobody else contacted them', 'Send the same message from 2 accounts'], ans: 0, why: 'Double-messaging looks unprofessional and hurts RUSHED\'s credibility.' },
          { q: 'A developer replies asking "How much will RUSHED pay?" What should a Scout do?', opts: ['Make up a big offer on the spot', 'Loop in Management/Owners to handle valuation and official offers'], ans: 1, why: 'Only Owners/Management authorize purchase offers and terms.' },
          { q: 'If a developer politely declines to sell, how should you respond?', opts: ['Thank them respectfully and mark Outreach as Declined', 'Spam follow-ups until they block you'], ans: 0, why: 'Developers often come back months later if you leave a great impression.' }
        ]
      },
      {
        id: 'opsec-standards',
        tag: 'Module 6',
        duration: '~3 min · 3-Q exam',
        title: 'Confidentiality, Data Accuracy & Promotion',
        summary: 'Protecting RUSHED\'s deal flow, keeping data clean, and graduating from Learning to Scout.',
        explain: 'Our competitive edge is our private list of Target Games, Auto-Finder takeover scores, and active outreach conversations. If leads leak to rival buyers, deals get bid up or stolen overnight. Everything inside the RUSHED dashboard is strictly confidential to the team — and our Discord bot automatically syncs roles so access stays locked to verified members.',
        example: 'To earn your official Scout role from Learning, you clear 3 concrete gates: 1) Pass all 6 Core Curriculum exams (100% each), 2) Pass the 4/4 Case-Study Practical Drill, and 3) Get 3 real Trial Dossiers marked Passed by Staff. Once certified, Staff give you the Scout role in Discord and full dashboard tools unlock automatically!',
        benchmarks: [
          'Gate 1: 6/6 Core Courses (100% score on every exam).',
          'Gate 2: 4/4 on the "Scout or Pass?" Practical Drill.',
          'Gate 3: 3 Passed Trial Dossiers graded by Staff.',
          'Scout Leaderboard: +1 pt per submission, +3 pts per approved target, +review stars, +5 pts per closed deal.'
        ],
        good: [
          'Keeping all leads, outreach notes, and screenshots strictly inside RUSHED.',
          'Using real Roblox links so hourly CCU/visit graphs track accurately.',
          'Submitting thoughtful, well-researched targets instead of low-effort spam.'
        ],
        bad: [
          'Sharing Target Games or Auto-Finder lists with friends outside RUSHED.',
          'Submitting duplicate games or made-up stats to farm points.',
          'Expecting Scout access without completing the Academy gates.'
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
        breakdown: [
          'CCU (640): Right inside our 50–5,000 acquirable sweet spot.',
          'Efficiency (3.37): Strong retention — active players are high compared to only 190K total visits.',
          'Likes (91%) & Update Gap (74d): Players love the game even with no recent updates, and a busy college solo dev is a classic willing seller.',
          'Monetization & IP: 100% original IP with only 2 gamepasses = big post-acquisition revenue upside.'
        ],
        answer: 'scout',
        why: 'TEXTBOOK SCOUT: Sweet-spot 640 CCU, strong 3.37 Efficiency, 91% likes, 74-day update gap with organic retention, solo dev with reachable Discord, original IP, and massive monetization upside.'
      },
      {
        id: 'c2',
        name: 'Jujutsu Piece Battlegrounds',
        genre: 'Fighting · Group (42K members)',
        stats: '1,950 CCU · 480K Visits · Efficiency 4.06 · 89% Likes · Updated 3 days ago',
        notes: 'Fast-growing anime arena brawler using copyrighted Jujutsu Kaisen & One Piece character names, models, and abilities.',
        breakdown: [
          'Numbers look tempting (1,950 CCU, 4.06 Efficiency, 89% likes), BUT look at the IP:',
          'Copyrighted Anime IP: Uses Jujutsu Kaisen & One Piece names/models without a license.',
          'Risk: One DMCA strike from the copyright holder permanently deletes the game and wipes out 100% of our investment.'
        ],
        answer: 'pass',
        why: 'AUTOMATIC PASS: Even though CCU and Efficiency look tempting, heavy copyrighted anime IP creates severe DMCA takedown risk that can delete the entire game overnight.'
      },
      {
        id: 'c3',
        name: 'Mega Pet Clicker Classic',
        genre: 'Simulator · Large Studio Group',
        stats: '380 CCU · 48M Visits · Efficiency 0.008 · 64% Likes · Updated 18 days ago',
        notes: '2021 simulator already packed with 22 expensive pay-to-win gamepasses, aggressive pop-up bundles, and declining 7-day CCU (-28%).',
        breakdown: [
          'Efficiency (0.008): Tiny! 48 million people have already tried it, and almost none stayed.',
          'Likes (64%): Below our 85% quality bar — signals frustrated players.',
          'Monetization & Trend: Already overloaded with 22 pay-to-win passes (no upside left) and CCU is shrinking (-28%).'
        ],
        answer: 'pass',
        why: 'CLEAR PASS: Tiny 0.008 Efficiency on 48M visits shows a burned-out legacy game, 64% likes signals player frustration, monetization is already maxed out, and CCU is shrinking.'
      },
      {
        id: 'c4',
        name: 'Trench Line Defense',
        genre: 'Tower Defense · Solo Developer',
        stats: '290 CCU · 115K Visits · Efficiency 2.52 · 88% Likes · Last updated 52 days ago',
        notes: 'Original WW-inspired stylized TD game with 18-min average playtime, +14% 7-day organic CCU growth, basic shop with no battle pass or starter pack. Dev X handle is linked in bio.',
        breakdown: [
          'CCU (290) & Efficiency (2.52): Solid acquirable size and strong Efficiency.',
          'Growth (+14% 7d) despite 52d update gap: Organic demand is actually growing on its own!',
          'Retention (18 min playtime) & Likes (88%): Very sticky core loop with easy monetization upside (starter pack / season pass) and a reachable solo dev.'
        ],
        answer: 'scout',
        why: 'STRONG SCOUT: 290 CCU in our sweet spot, 2.52 Efficiency, 88% likes, growing CCU despite no update in 52 days, original IP, clear monetization room, and reachable solo dev.'
      }
    ];

    let activeTrainTab = null;
    let openCourseId = null;
    let courseSlide = 0; // 0: Explain, 1: Numbers & Benchmarks, 2: Good vs Bad, 3: Exam
    let drillIdx = 0;
    let drillPicks = {};
    let drillExplainOpen = false;
    let staffTrialFilter = 'pending';
    let lastDrillResults = null;

    const getTrainTabs = () => (isStaff() ? ['roadmap', 'courses', 'drill', 'trials', 'staff'] : ['roadmap', 'courses', 'drill', 'trials']);
    const setTrainTab = tab => {
      const tabs = getTrainTabs();
      if (!tabs.includes(tab)) tab = 'roadmap';
      activeTrainTab = tab;
      $$('#train-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.trainTab === tab)));
      $$('#view-training .train-panel').forEach(p => { p.hidden = p.id !== `train-panel-${tab}`; });
      const idx = tabs.indexOf(tab);
      const prevBtn = $('#train-prev-tab'), nextBtn = $('#train-next-tab');
      if (prevBtn) prevBtn.disabled = idx <= 0;
      if (nextBtn) nextBtn.disabled = idx >= tabs.length - 1;
      const activeBtn = $(`#train-tabs button[data-train-tab="${tab}"]`);
      if (activeBtn && activeBtn.scrollIntoView) activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    };
    $$('#train-tabs button').forEach(b => b.addEventListener('click', () => { setTrainTab(b.dataset.trainTab); renderTraining(); }));
    $('#train-prev-tab').addEventListener('click', () => {
      const tabs = getTrainTabs(), i = tabs.indexOf(activeTrainTab);
      if (i > 0) { setTrainTab(tabs[i - 1]); renderTraining(); }
    });
    $('#train-next-tab').addEventListener('click', () => {
      const tabs = getTrainTabs(), i = tabs.indexOf(activeTrainTab);
      if (i < tabs.length - 1) { setTrainTab(tabs[i + 1]); renderTraining(); }
    });
    $$('#staff-trial-chips button').forEach(b => b.addEventListener('click', () => {
      staffTrialFilter = b.dataset.tf;
      $$('#staff-trial-chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      renderTraining();
    }));

    // Left/Right keyboard arrows let users move smoothly side-to-side inside Scout Academy!
    document.addEventListener('keydown', e => {
      if (!me || $('#view-training').hidden) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      if (activeTrainTab === 'courses' && openCourseId) {
        const next = Math.max(0, Math.min(3, courseSlide + dir));
        if (next !== courseSlide) { courseSlide = next; renderTraining(); }
      } else if (activeTrainTab === 'drill') {
        const next = Math.max(0, Math.min(DRILL_CASES.length - 1, drillIdx + dir));
        if (next !== drillIdx) { drillIdx = next; drillExplainOpen = false; renderTraining(); }
      } else {
        const tabs = getTrainTabs(), i = tabs.indexOf(activeTrainTab);
        const next = Math.max(0, Math.min(tabs.length - 1, i + dir));
        if (next !== i) { setTrainTab(tabs[next]); renderTraining(); }
      }
    });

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
            return say(note, `Filled in from Roblox. ${likeText(data)} likes, updated ${sinceText(daysSince(data.updated))}.`);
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
      const id = placeId(v('Link'));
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

    const buildQuizHelper = (openByDefault = false) => {
      const cIn = el('input', { type: 'number', min: 0, value: '600', placeholder: 'CCU' });
      const vIn = el('input', { type: 'number', min: 1, value: '300000', placeholder: 'Visits' });
      const effOut = el('p', { class: 'live-eff' });
      const rIn = el('input', { type: 'number', min: 0, value: '1000000', placeholder: 'Gross Robux' });
      const devOut = el('p', { class: 'hint' });
      const upd = () => {
        const c = Number(cIn.value) || 0, v = Number(vIn.value) || 0;
        const r = v > 0 ? (c / v) * 1000 : 0;
        effOut.textContent = v > 0 ? `Efficiency = (${c} ÷ ${v.toLocaleString()}) × 1,000 = ${r.toFixed(2)} · ${verdict(r)}` : 'Enter visits > 0';
        const gross = Math.max(0, Number(rIn.value) || 0);
        const net = gross * 0.7;
        devOut.textContent = `After 30% Roblox cut: ${fmt(net)} R$ net ≈ $${Math.round(net * 0.0035).toLocaleString()} DevEx USD`;
      };
      [cIn, vIn, rIn].forEach(i => i.addEventListener('input', upd));
      upd();
      const det = el('details', { class: 'quiz-helper', open: openByDefault },
        el('summary', {}, '⌘ Scout Scratchpad · Efficiency & DevEx Calculator (click to toggle)'),
        el('div', { class: 'quiz-helper-body' },
          el('div', { class: 'inline' }, el('label', {}, 'CCU', cIn), el('label', {}, 'Total Visits', vIn)),
          effOut,
          el('div', { class: 'inline' }, el('label', {}, 'Gross Robux (30% cut helper)', rIn)),
          devOut,
          el('p', { class: 'hint' }, 'Sweet spot: 50–5,000 CCU · Likes ≥ 85% · Update gap 30–180d · Original IP (no copyrighted anime/brands).')));
      return det;
    };

    function renderTraining() {
      if (!activeTrainTab) activeTrainTab = isStaff() ? 'staff' : 'roadmap';
      setTrainTab(activeTrainTab);
      const exempt = isScout();
      const myProg = new Map(trainingProg.filter(p => p.user_id === me.id).map(p => [p.module_id, p]));
      const doneCourses = COURSES.filter(c => myProg.get(c.id)?.completed).length;
      const drillDone = !!myProg.get(DRILL_ID)?.completed;
      const myTrials = trials.filter(t => t.user_id === me.id);
      const passedTrials = myTrials.filter(t => t.status === 'passed').length;
      const certified = exempt || (doneCourses >= COURSES.length && drillDone && passedTrials >= REQUIRED_TRIALS);
      const totalPoints = COURSES.length + 1 + REQUIRED_TRIALS;
      const earnedPoints = doneCourses + (drillDone ? 1 : 0) + Math.min(REQUIRED_TRIALS, passedTrials);
      const pct = exempt ? 100 : Math.round((earnedPoints / totalPoints) * 100);
      const roleLabel = ROLES[me.role] || me.role;

      $('#train-summary-pill').className = `pill ${certified ? 'approved' : 'learning'}`;
      $('#train-summary-pill').textContent = exempt
        ? `Exempt: ${roleLabel}`
        : certified
          ? 'Certified, ready for Scout'
          : `${pct}% Certified`;
      $('#train-prog-bar').style.setProperty('--w', `${pct}%`);
      $('#train-prog-text').textContent = exempt
        ? (isStaff()
            ? `As ${roleLabel}, you don't need to complete Scout Academy — you already have full access. Use Staff Grading to grade trainee trials, or browse any lesson as reference.`
            : `As ${roleLabel}, you're already certified and have full scouting access — Scout Academy is optional for you.`)
        : certified
          ? 'All 3 gates cleared! Let Staff know in Discord to receive your Scout role.'
          : `${pct}% complete · ${doneCourses}/${COURSES.length} courses · Drill ${drillDone ? 'passed' : 'pending'} · ${passedTrials}/${REQUIRED_TRIALS} trials passed`;

      // Gate cards on Roadmap tab
      const gateCard = (num, title, desc, done, stat, btnLabel, targetTab) => el('article', { class: `gate${done ? ' done' : ''}` },
        el('div', { class: 'sub-top' }, el('span', { class: 'eyebrow' }, `Gate ${num}`), pill(done ? 'approved' : 'learning', stat)),
        el('h3', {}, title),
        el('p', {}, desc),
        el('div', { class: 'row-btns' }, el('button', { type: 'button', class: `btn btn-sm ${done ? 'btn-ghost' : 'btn-discord'}`, onclick: () => { setTrainTab(targetTab); renderTraining(); } }, btnLabel)));
      $('#train-gates').replaceChildren(
        gateCard(1, 'Core Curriculum', 'Step through all 6 interactive RUSHED lessons and score 100% on every exam.', exempt || doneCourses >= COURSES.length, exempt ? `Exempt (${roleLabel})` : `${doneCourses}/${COURSES.length} passed`, exempt ? 'Preview courses' : (doneCourses >= COURSES.length ? 'Review courses' : 'Start courses'), 'courses'),
        gateCard(2, 'Case-Study Practical Drill', 'Slide through 4 realistic Roblox games, inspect their stats, and make the right Scout or Pass call.', exempt || drillDone, exempt ? `Exempt (${roleLabel})` : (drillDone ? '4/4 Passed' : 'Not passed'), exempt ? 'Preview drill' : (drillDone ? 'Review drill' : 'Take drill'), 'drill'),
        gateCard(3, 'Live Scouting Trials', `Submit ${REQUIRED_TRIALS} real Roblox game dossiers and get them passed by Staff.`, exempt || passedTrials >= REQUIRED_TRIALS, exempt ? `Exempt (${roleLabel})` : `${passedTrials}/${REQUIRED_TRIALS} passed`, exempt ? (isStaff() ? 'Open staff grading' : 'View trials') : 'Open trials', exempt && isStaff() ? 'staff' : 'trials')
      );

      // Courses tab: Interactive 4-Slide Lesson Reader + 6-module grid
      const reader = $('#course-reader');
      const cIdx = COURSES.findIndex(c => c.id === openCourseId);
      const activeCourse = cIdx >= 0 ? COURSES[cIdx] : null;
      if (activeCourse) {
        const saved = myProg.get(activeCourse.id);
        const done = !!(saved && saved.completed);
        const SLIDE_NAMES = ['1 · The Idea', '2 · Numbers & Rules', '3 · Good vs Bad', '4 · Exam'];
        const stepPills = el('div', { class: 'step-pills' }, ...SLIDE_NAMES.map((label, si) =>
          el('button', {
            type: 'button',
            'aria-current': si === courseSlide ? 'step' : null,
            onclick: () => { courseSlide = si; renderTraining(); },
          }, label)
        ));

        let stageContent;
        if (courseSlide === 0) {
          stageContent = el('div', { class: 'slide-stage' },
            el('span', { class: 'eyebrow' }, 'Step 1 of 4: the plain-English version'),
            el('h3', {}, 'What this means & why RUSHED cares'),
            el('p', {}, activeCourse.explain),
            el('div', { class: 'callout' }, el('b', {}, 'Real-world Roblox example'), activeCourse.example));
        } else if (courseSlide === 1) {
          const kids = [
            el('span', { class: 'eyebrow' }, 'Step 2 of 4: benchmarks and formula'),
            el('h3', {}, 'How to read the numbers like a Scout'),
            el('div', { class: 'reader-box' }, el('h4', {}, 'Key Benchmarks'), el('ul', {}, activeCourse.benchmarks.map(x => el('li', {}, x)))),
          ];
          if (activeCourse.hasCalculator) {
            const cIn = el('input', { type: 'number', min: 0, value: '400', placeholder: 'e.g. 400' });
            const vIn = el('input', { type: 'number', min: 1, value: '120000', placeholder: 'e.g. 120000' });
            const out = el('p', { class: 'live-eff' });
            const calc = () => {
              const c = Number(cIn.value) || 0, v = Number(vIn.value) || 0;
              const r = v > 0 ? (c / v) * 1000 : 0;
              out.textContent = v > 0 ? `Result: ${r.toFixed(2)} Efficiency Factor · ${verdict(r)}` : 'Enter visits above 0 to calculate.';
            };
            cIn.addEventListener('input', calc); vIn.addEventListener('input', calc); calc();
            kids.push(el('div', { class: 'calc-box' },
              el('b', {}, 'Try it yourself · Interactive Efficiency Calculator'),
              el('div', { class: 'inline' }, el('label', {}, 'Current CCU', cIn), el('label', {}, 'Total Visits', vIn)),
              out));
          }
          stageContent = el('div', { class: 'slide-stage' }, ...kids);
        } else if (courseSlide === 2) {
          stageContent = el('div', { class: 'slide-stage' },
            el('span', { class: 'eyebrow' }, 'Step 3 of 4: side by side'),
            el('h3', {}, 'What gets approved vs. what gets skipped'),
            el('div', { class: 'compare-grid' },
              el('div', { class: 'cmp good' }, el('h4', {}, 'Strong signal'), el('ul', {}, activeCourse.good.map(x => el('li', {}, x)))),
              el('div', { class: 'cmp bad' }, el('h4', {}, 'Red flag, skip it'), el('ul', {}, activeCourse.bad.map(x => el('li', {}, x))))));
        } else {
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
            el('button', { type: 'submit', class: 'btn btn-ok' }, done ? 'Retake exam' : 'Check answers (100% to pass)')), qNote);
          qForm.addEventListener('submit', e => {
            e.preventDefault();
            let score = 0;
            for (let qi = 0; qi < activeCourse.quiz.length; qi++) {
              const pick = $(`input[name="q${qi}"]:checked`, qForm);
              if (!pick) return say(qNote, 'Answer every question before submitting.', true);
              const right = Number(pick.value) === activeCourse.quiz[qi].ans;
              if (right) score++;
              qHints[qi].hidden = false;
              say(qHints[qi], `${right ? 'Correct: ' : 'Incorrect: '}${activeCourse.quiz[qi].why}`, !right);
            }
            if (score < activeCourse.quiz.length) return say(qNote, `Score: ${score}/${activeCourse.quiz.length}. Read the explanations above and try again until you hit 100%.`, true);
            busy($('button[type=submit]', qForm), async () => {
              const ok = await run(sb.from('training_progress').upsert({
                user_id: me.id, module_id: activeCourse.id, completed: true, quiz_score: score, quiz_total: activeCourse.quiz.length,
                completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
              }, { onConflict: 'user_id,module_id' }), `Passed "${activeCourse.title}" (100%)!`);
              if (ok) {
                if (cIdx < COURSES.length - 1) { openCourseId = COURSES[cIdx + 1].id; courseSlide = 0; }
                else { openCourseId = null; setTrainTab('drill'); }
                renderTraining();
              }
            });
          });
          stageContent = el('div', { class: 'slide-stage' },
            el('span', { class: 'eyebrow' }, 'Step 4 of 4: exam'),
            el('h3', {}, 'Prove you know it'),
            buildQuizHelper(activeCourse.id === 'eff-factor' || activeCourse.id === 'valuation-monetization'),
            qForm);
        }

        const slideFoot = el('div', { class: 'slide-foot' },
          el('div', { class: 'row-btns' },
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: courseSlide === 0, onclick: () => { courseSlide--; renderTraining(); } }, 'Previous slide'),
            courseSlide < 3
              ? el('button', { type: 'button', class: 'btn btn-discord btn-sm', onclick: () => { courseSlide++; renderTraining(); } }, 'Next slide')
              : ''),
          el('div', { class: 'row-btns' },
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: cIdx <= 0, onclick: () => { openCourseId = COURSES[cIdx - 1].id; courseSlide = 0; renderTraining(); } }, 'Prev module'),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: cIdx >= COURSES.length - 1, onclick: () => { openCourseId = COURSES[cIdx + 1].id; courseSlide = 0; renderTraining(); } }, 'Next module')));

        reader.hidden = false;
        reader.replaceChildren(el('div', { class: 'reader' },
          el('div', { class: 'view-head' },
            el('div', {}, el('span', { class: 'eyebrow' }, `${activeCourse.tag} · ${activeCourse.duration}`), el('h2', {}, activeCourse.title)),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { openCourseId = null; renderTraining(); } }, 'All modules')),
          stepPills,
          stageContent,
          slideFoot));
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
            pill(done ? 'approved' : 'learning', done ? `Passed ${saved.quiz_score}/${saved.quiz_total}` : c.duration)),
          el('h3', {}, c.title),
          el('p', {}, c.summary),
          el('div', { class: 'row-btns' },
            el('button', { type: 'button', class: `btn btn-sm ${done ? 'btn-ghost' : 'btn-discord'}`, onclick: () => { openCourseId = c.id; courseSlide = 0; renderTraining(); reader.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); } }, done ? 'Review module' : 'Start lesson')));
      }));

      // Practical Drill tab ("Scout or Pass?" interactive side-to-side Case Slider)
      $('#drill-status-pill').className = `pill ${drillDone ? 'approved' : 'learning'}`;
      $('#drill-status-pill').textContent = drillDone ? 'Passed 4/4' : 'Not passed yet';
      const df = $('#drill-form');
      const dc = DRILL_CASES[drillIdx];
      const pick = drillPicks[dc.id] || null;
      const res = lastDrillResults && lastDrillResults[dc.id];
      const answeredCount = DRILL_CASES.filter(x => !!drillPicks[x.id]).length;
      const caseDots = el('div', { class: 'step-pills' }, ...DRILL_CASES.map((c, i) =>
        el('button', {
          type: 'button',
          class: drillPicks[c.id] ? 'done-dot' : '',
          'aria-current': i === drillIdx ? 'step' : null,
          onclick: () => { drillIdx = i; drillExplainOpen = false; renderTraining(); },
        }, `Case ${i + 1}${drillPicks[c.id] ? ` (${drillPicks[c.id]})` : ''}`)
      ));
      const choose = val => {
        drillPicks[dc.id] = val;
        lastDrillResults = null;
        renderTraining();
      };
      df.replaceChildren(
        caseDots,
        buildQuizHelper(false),
        el('article', { class: `drill-card${res ? (res.ok ? ' right' : ' wrong') : ''}` },
          el('div', { class: 'sub-top' },
            el('span', { class: 'eyebrow' }, `Case study ${drillIdx + 1} of ${DRILL_CASES.length}`),
            el('span', { class: 'hint' }, dc.genre)),
          el('h2', {}, dc.name),
          el('p', { style: 'margin:0;font-weight:700' }, dc.stats),
          el('p', { class: 'muted', style: 'margin:0' }, dc.notes),
          el('div', { class: 'row-btns' },
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { drillExplainOpen = !drillExplainOpen; renderTraining(); } }, drillExplainOpen ? 'Hide number breakdown' : 'Explain these numbers ?')),
          drillExplainOpen ? el('div', { class: 'stat-explain' }, el('b', {}, 'How to read this game\'s numbers:'), el('ul', { style: 'margin:0;padding-left:18px' }, dc.breakdown.map(b => el('li', {}, b)))) : '',
          el('div', { class: 'drill-choices' },
            el('button', { type: 'button', class: `btn btn-ghost drill-pick${pick === 'scout' ? ' selected' : ''}`, onclick: () => choose('scout') }, 'Scout: Recommend for acquisition'),
            el('button', { type: 'button', class: `btn btn-ghost drill-pick${pick === 'pass' ? ' selected' : ''}`, onclick: () => choose('pass') }, 'Pass: Reject / skip this game')),
          res ? el('p', { class: `note${res.ok ? '' : ' err'}` }, `${res.ok ? 'Correct. ' : 'Wrong call. '}${dc.why}`) : '',
          el('div', { class: 'slide-foot' },
            el('div', { class: 'row-btns' },
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: drillIdx === 0, onclick: () => { drillIdx--; drillExplainOpen = false; renderTraining(); } }, 'Previous case'),
              el('button', { type: 'button', class: 'btn btn-discord btn-sm', disabled: drillIdx >= DRILL_CASES.length - 1, onclick: () => { drillIdx++; drillExplainOpen = false; renderTraining(); } }, 'Next case')),
            el('button', { type: 'submit', class: 'btn btn-ok btn-sm', disabled: answeredCount < DRILL_CASES.length },
              answeredCount < DRILL_CASES.length ? `Answered ${answeredCount}/${DRILL_CASES.length} cases` : (drillDone ? 'Re-grade all 4 cases' : 'Grade my 4 decisions'))))
      );
      if (!df.dataset.bound) {
        df.dataset.bound = '1';
        df.addEventListener('submit', e => {
          e.preventDefault();
          const note = $('#drill-note');
          const results = {};
          let score = 0;
          for (const item of DRILL_CASES) {
            if (!drillPicks[item.id]) return say(note, 'Make a Scout or Pass decision on all 4 cases first.', true);
            const ok = drillPicks[item.id] === item.answer;
            if (ok) score++;
            results[item.id] = { pick: drillPicks[item.id], ok };
          }
          lastDrillResults = results;
          // Jump to the first missed case so they immediately see the explanation!
          const firstMiss = DRILL_CASES.findIndex(item => !results[item.id].ok);
          if (firstMiss >= 0) drillIdx = firstMiss;
          renderTraining();
          if (score < DRILL_CASES.length) {
            return say(note, `You scored ${score}/${DRILL_CASES.length}. Check the feedback on the missed case(s) using ← / → and grade again until you hit 4/4.`, true);
          }
          busy($('button[type=submit]', df), async () => {
            const ok = await run(sb.from('training_progress').upsert({
              user_id: me.id, module_id: DRILL_ID, completed: true, quiz_score: score, quiz_total: DRILL_CASES.length,
              completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
            }, { onConflict: 'user_id,module_id' }), 'Case-Study Practical Drill passed (4/4)!');
            if (ok) say(note, 'Passed 4/4! Gate 2 is cleared — move on to Gate 3 (Scouting Trials).');
          });
        });
      }

      // Trials tab: My submitted dossiers
      $('#my-trials-count').textContent = `${passedTrials}/${REQUIRED_TRIALS} passed · ${myTrials.length} total`;
      $('#my-trials').replaceChildren(...myTrials.map(t => el('article', { class: `sub ${t.status === 'passed' ? 'approved' : t.status === 'needs_work' ? 'rejected' : 'pending'}` },
        el('div', { class: 'sub-top' }, pill(t.status, TRIAL_STATUS[t.status] || t.status), el('span', {}, ago(t.created_at))),
        el('h3', {}, el('a', { href: robloxUrl(t.link) || '#', target: '_blank', rel: 'noopener noreferrer' }, t.name)),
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
            el('span', { role: 'cell', 'data-label': 'Discord' }, m.discord ? `${m.discord}${m.discord_id ? ' (linked)' : ''}` : '—'),
            el('span', { role: 'cell', 'data-label': 'Courses' }, `${cDone} / ${COURSES.length}`),
            el('span', { role: 'cell', 'data-label': 'Drill' }, pill(dDone ? 'approved' : 'pending', dDone ? '4/4' : 'Pending')),
            el('span', { role: 'cell', 'data-label': 'Trials' }, `${tPass} / ${REQUIRED_TRIALS}`),
            el('span', { role: 'cell', 'data-label': 'Readiness' }, pill(ready ? 'approved' : 'learning', ready ? 'Ready for Scout' : 'In training')));
        }));

        const shownTrials = trials.filter(t => staffTrialFilter === 'all' || t.status === staffTrialFilter);
        $('#staff-trials').replaceChildren(...shownTrials.map(t => {
          const fb = el('textarea', { rows: 2, maxlength: 800, placeholder: 'Grading feedback for trainee (mention thesis strength, socials, or red flags)' }, t.feedback || '');
          const grade = status => run(sb.from('trial_submissions').update({ status, feedback: fb.value.trim() || null }).eq('id', t.id), status === 'passed' ? 'Trial marked Passed' : 'Requested revision from trainee.');
          return el('article', { class: `sub ${t.status === 'passed' ? 'approved' : t.status === 'needs_work' ? 'rejected' : 'pending'}` },
            el('div', { class: 'sub-top' }, pill(t.status, TRIAL_STATUS[t.status] || t.status), el('span', {}, `by ${nameOf(t.user_id)} · ${ago(t.created_at)}`)),
            el('h3', {}, el('a', { href: robloxUrl(t.link) || '#', target: '_blank', rel: 'noopener noreferrer' }, t.name)),
            el('p', {}, `${t.genre} · ${fmt(t.ccu)} CCU · ${fmt(t.visits)} visits · eff ${eff(t).toFixed(2)}`),
            el('p', { class: 'dossier-text' }, t.pitch),
            fb,
            el('div', { class: 'row-btns' },
              el('button', { type: 'button', class: 'btn btn-ok btn-sm', onclick: () => grade('passed') }, 'Pass trial'),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => grade('needs_work') }, 'Request revision'),
              el('button', { type: 'button', class: 'btn btn-red btn-sm', onclick: e => busy(e.currentTarget, () => promoteTrialToLive(t)) }, 'Promote to live')));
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
            return say(note, `Filled in from Roblox. ${data.creator_name ? `Made by ${data.creator_name}${data.creator_type === 'Group' ? ' (group)' : ''}, ` : ''}${likeText(data)} likes, last updated ${sinceText(daysSince(data.updated))}.`);
          }
          await new Promise(res => setTimeout(res, 1500));
        }
        if (lookupFor === id) say(note, 'Roblox is slow to answer. Fill the numbers in by hand, or try again in a minute.', true);
      })();
    });
    const readGameForm = (f, msg) => {
      const v = k => (f[k] ? f[k].value.trim() : '');
      const id = placeId(v('Link'));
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
      $('#h-subs').textContent = isStaff() ? 'Review queue' : 'Your submissions.';
      const list = games.filter(g => (subFilter === 'all' || g.status === subFilter) && (!mineOnly || g.submitted_by === me.id));
      $('#subs').replaceChildren(...list.map(g => el('article', { class: `sub ${g.status}` },
        el('div', { class: 'sub-top' }, pill(g.status, STATUS[g.status]), el('span', {}, ago(g.created_at))),
        el('h3', {}, g.name),
        el('p', {}, `${g.genre} · ${fmt(g.ccu)} CCU · ${fmt(g.visits)} visits · efficiency ${eff(g).toFixed(1)}`),
        g.rating || g.review_comment ? el('p', {}, stars(g.rating), g.review_comment ? ` “${g.review_comment}”` : '') : '',
        socials(g),
        el('div', { class: 'sub-foot' }, el('span', {}, `by ${byName(g)}`),
          el('button', { type: 'button', class: `btn btn-sm ${isStaff() && g.status === 'pending' ? 'btn-red' : 'btn-ghost'}`, onclick: () => openGame(g.id) }, isStaff() && g.status === 'pending' ? 'Review' : 'Details')))));
      $('#subs-empty').hidden = list.length > 0;
      $('#subs-empty').textContent = subFilter === 'pending' ? (isStaff() ? 'Nothing waiting for review.' : 'None of your games are waiting.') : 'Nothing here.';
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
        el('span', { class: 'pos' }, String(i + 1)),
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
            el('span', { class: 'person' }, avatar(t.username, t.discord_avatar), el('span', {}, el('b', {}, t.username), el('small', {}, `signed up ${ago(t.created_at)}`))),
            el('span', {}, el('small', { class: 'hint' }, 'Discord'), el('div', {}, t.discord ? `${t.discord}${t.discord_id ? ' (linked)' : ''}` : '—'), t.roblox ? el('small', { class: 'hint' }, `Roblox: ${t.roblox}`) : ''),
            el('span', { class: 'row-btns' }, sel,
              el('button', { type: 'button', class: 'btn btn-ok btn-sm', onclick: () => run(sb.from('profiles').update({ status: 'approved', role: sel.value }).eq('id', t.id), `${t.username} is verified.`) }, 'Verify'),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => confirm(`Decline ${t.username}'s account?`) && run(sb.from('profiles').update({ status: 'rejected' }).eq('id', t.id), 'Declined.') }, 'Decline')));
        }));
        $('#pending-empty').hidden = pending.length > 0;
      }
      const shown = team.filter(t => t.status !== 'pending' && (isOwner() || t.status === 'approved'))
        .sort((a, b) => Object.keys(ROLES).indexOf(a.role) - Object.keys(ROLES).indexOf(b.role) || a.username.localeCompare(b.username));
      $('#team-rows').replaceChildren(...shown.map(t => {
        const edit = canEditMember(t);
        return el('div', { class: 'tr', role: 'row' },
          el('span', { role: 'cell', class: 'person' }, avatar(t.username, t.discord_avatar), el('span', {}, el('b', {}, t.username, t.id === me.id ? ' (you)' : ''))),
          el('span', { role: 'cell', 'data-label': 'Discord' }, t.discord ? `${t.discord}${t.discord_id ? ' (linked)' : ''}` : '—'),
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

    /* ---------- Live Discord Tickets & Custom Form Builder (Staff+) ---------- */
    let tfTab = 'tickets', tktFilter = 'open', activeTktId = null, fsubFilter = 'pending', editingFormId = 'staff-app', tfBound = false;

    const queueTicketAction = async (channel_id, action, payload = {}, okMsg = 'Sent to Discord bot!') => {
      const { error } = await sb.from('discord_ticket_actions').insert({
        channel_id, actor_id: me.id, actor_name: me.username, action, payload,
      });
      if (error) { toast(friendly(error), true); return false; }
      toast(okMsg);
      setTimeout(async () => { await loadAll(); renderTicketsAndForms(); }, 1800);
      return true;
    };

    const loadTicketDetail = async chId => {
      activeTktId = chId;
      const box = $('#tkt-detail');
      const t = dTickets.find(x => x.channel_id === chId);
      if (!t) { box.replaceChildren(el('p', { class: 'empty' }, 'Select a ticket on the left.')); return; }
      const { data: msgs } = await sb.from('discord_ticket_messages').select('*').eq('channel_id', chId).order('created_at', { ascending: true }).limit(200);
      if (activeTktId !== chId) return;

      const replyIn = el('textarea', { rows: 2, maxlength: 1800, placeholder: 'Type a reply to send directly into this Discord ticket, or save as a private Staff note…' });
      const prioSel = el('select', { 'aria-label': 'Priority', style: 'min-height:34px;padding:4px 8px;width:auto', onchange: e => queueTicketAction(chId, 'priority', { level: e.target.value }, `Priority → ${e.target.value}`) },
        [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']].map(([k, l]) => el('option', { value: k, selected: t.priority === k }, l)));

      const feed = el('div', { class: 'ticket-feed' },
        ...(msgs && msgs.length
          ? msgs.map(m => el('div', { class: `tmsg${m.is_internal_note ? ' internal' : m.is_staff ? ' staff' : ''}` },
              el('div', { class: 'tmsg-head' }, el('b', {}, m.is_internal_note ? `Staff note · ${m.author_name}` : m.author_name), el('span', {}, ago(m.created_at))),
              el('p', {}, m.content)))
          : [el('p', { class: 'empty' }, 'No messages mirrored yet. Messages posted in Discord appear here automatically.')]));

      box.replaceChildren(
        el('div', { class: 'box-head' },
          el('div', {},
            el('span', { class: 'eyebrow' }, `Ticket #${String(t.ticket_num).padStart(3, '0')}, ${t.department}, ${t.status}`),
            el('h2', { style: 'font-size:22px;margin-top:4px' }, t.opener_name)),
          el('div', { class: 'row-btns' },
            prioSel,
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => queueTicketAction(chId, 'claim', {}, 'Updated ticket claim.') }, t.claimed_by_name ? `Claimed (${t.claimed_by_name})` : 'Claim'),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => queueTicketAction(chId, 'staff_thread', {}, 'Creating private Staff Thread in Discord…') }, 'Staff thread'),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => queueTicketAction(chId, 'escalate', {}, 'Escalated to Owners!') }, 'Escalate'),
            el('button', { type: 'button', class: 'btn btn-ok btn-sm', onclick: () => queueTicketAction(chId, 'promote', {}, 'Promoting opener to Scout (Discord + Website)…') }, 'Promote to Scout'),
            t.status === 'open'
              ? el('button', { type: 'button', class: 'btn btn-red btn-sm', onclick: () => queueTicketAction(chId, 'close', { reason: `Closed via Dashboard by ${me.username}` }, 'Locking ticket in Discord…') }, 'Close')
              : el('button', { type: 'button', class: 'btn btn-ok btn-sm', onclick: () => queueTicketAction(chId, 'reopen', {}, 'Reopening ticket in Discord…') }, 'Reopen'))),
        el('p', { class: 'muted small' }, `${t.subject || ''}${t.details ? ` — ${t.details}` : ''}`),
        feed,
        replyIn,
        el('div', { class: 'row-btns' },
          el('button', { type: 'button', class: 'btn btn-discord btn-sm', onclick: async () => {
            const text = replyIn.value.trim(); if (!text) return;
            if (await queueTicketAction(chId, 'reply', { text }, 'Reply sent to Discord!')) { replyIn.value = ''; setTimeout(() => loadTicketDetail(chId), 1500); }
          } }, 'Send reply to Discord'),
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: async () => {
            const text = replyIn.value.trim(); if (!text) return;
            if (await queueTicketAction(chId, 'note', { text }, 'Private Staff note saved!')) { replyIn.value = ''; setTimeout(() => loadTicketDetail(chId), 1500); }
          } }, 'Add private staff note'),
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => loadTicketDetail(chId) }, 'Refresh'))
      );
      feed.scrollTop = feed.scrollHeight;
    };

    const fillFormBuilder = formObj => {
      const fb = $('#form-builder');
      if (!fb) return;
      const f = formObj || { id: '', title: '', description: '', button_label: 'Apply Now', channel_id: '', review_channel_id: '', ping_role_id: '', reward_role_id: '', enabled: true, questions: [] };
      fb.id.value = f.id || '';
      fb.id.readOnly = !!formObj;
      fb.title.value = f.title || '';
      fb.description.value = f.description || '';
      fb.button_label.value = f.button_label || 'Apply Now';
      fb.channel_id.value = f.channel_id || '';
      fb.review_channel_id.value = f.review_channel_id || '';
      fb.ping_role_id.value = f.ping_role_id || '';
      fb.reward_role_id.value = f.reward_role_id || '';
      fb.enabled.checked = f.enabled !== false;
      const qs = Array.isArray(f.questions) ? f.questions : [];
      const qBox = $('#fb-questions');
      qBox.replaceChildren(...[0, 1, 2, 3, 4].map(i => {
        const q = qs[i] || {};
        return el('div', { class: 'q-row' },
          el('input', { name: `q_label_${i}`, value: q.label || '', maxlength: 45, placeholder: `Question ${i + 1}${i === 0 ? ' (required)' : ' (optional)'}` }),
          el('select', { name: `q_style_${i}` },
            el('option', { value: 'short', selected: q.style !== 'paragraph' }, 'Short line'),
            el('option', { value: 'paragraph', selected: q.style === 'paragraph' }, 'Paragraph')));
      }));
    };

    function bindTicketsAndForms() {
      if (tfBound) return;
      tfBound = true;
      $$('#tf-tabs button').forEach(b => b.addEventListener('click', () => {
        tfTab = b.dataset.tfTab;
        $$('#tf-tabs button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        $('#tf-panel-tickets').hidden = tfTab !== 'tickets';
        $('#tf-panel-forms').hidden = tfTab !== 'forms';
        renderTicketsAndForms();
      }));
      $$('#tkt-filter-chips button').forEach(b => b.addEventListener('click', () => {
        tktFilter = b.dataset.tkf;
        $$('#tkt-filter-chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        renderTicketsAndForms();
      }));
      $$('#fsub-chips button').forEach(b => b.addEventListener('click', () => {
        fsubFilter = b.dataset.fsf;
        $$('#fsub-chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        renderTicketsAndForms();
      }));
      $('#fb-select').addEventListener('change', e => {
        editingFormId = e.target.value;
        fillFormBuilder(dForms.find(x => x.id === editingFormId) || null);
      });
      $('#fb-new').addEventListener('click', () => {
        editingFormId = null;
        fillFormBuilder(null);
        $('#form-builder').id.focus();
      });
      const readBuilderForm = () => {
        const fb = $('#form-builder'), msg = $('#fb-note');
        const id = fb.id.value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        const title = fb.title.value.trim();
        if (!/^[a-z0-9_-]{2,40}$/.test(id)) { say(msg, 'Form ID must be 2–40 lowercase letters, numbers, - or _.', true); return null; }
        if (!title) { say(msg, 'Add a Form Title.', true); return null; }
        const questions = [];
        for (let i = 0; i < 5; i++) {
          const label = fb[`q_label_${i}`].value.trim();
          if (label) questions.push({ label, style: fb[`q_style_${i}`].value, required: true, placeholder: '' });
        }
        if (!questions.length) { say(msg, 'Add at least 1 question.', true); return null; }
        return {
          id, title, description: fb.description.value.trim(),
          button_label: fb.button_label.value.trim() || 'Apply Now',
          channel_id: fb.channel_id.value.trim() || null,
          review_channel_id: fb.review_channel_id.value.trim() || null,
          ping_role_id: fb.ping_role_id.value.trim() || null,
          reward_role_id: fb.reward_role_id.value.trim() || null,
          enabled: fb.enabled.checked, questions,
          updated_by: me.id, updated_at: new Date().toISOString(),
        };
      };
      $('#form-builder').addEventListener('submit', e => {
        e.preventDefault();
        const row = readBuilderForm(); if (!row) return;
        busy($('button[type=submit]', e.currentTarget), async () => {
          const ok = await run(sb.from('discord_forms').upsert(row, { onConflict: 'id' }), `Saved form "${row.title}"!`);
          if (ok) { editingFormId = row.id; say($('#fb-note'), `Saved! Use /form-panel ${row.id} in Discord or press Post form to Discord.`); }
        });
      });
      $('#fb-post-now').addEventListener('click', e => {
        const row = readBuilderForm(); if (!row) return;
        if (!row.channel_id || !/^\d{17,22}$/.test(row.channel_id)) {
          return say($('#fb-note'), 'Paste a numeric Discord Post Channel ID first (or run /form-panel ' + row.id + ' directly in Discord).', true);
        }
        busy(e.currentTarget, async () => {
          row.post_requested_at = new Date().toISOString();
          const ok = await run(sb.from('discord_forms').upsert(row, { onConflict: 'id' }), 'Queued form panel post to Discord!');
          if (ok) { editingFormId = row.id; say($('#fb-note'), 'Sent! The Discord bot is posting the form panel into that channel right now.'); }
        });
      });
      $('#fb-delete').addEventListener('click', () => {
        if (!editingFormId) return;
        if (!confirm(`Delete form "${editingFormId}" and its submissions?`)) return;
        run(sb.from('discord_forms').delete().eq('id', editingFormId), 'Form deleted.').then(ok => {
          if (ok) { editingFormId = dForms[0]?.id || null; fillFormBuilder(dForms[0] || null); }
        });
      });
    }

    function renderTicketsAndForms() {
      if (!isStaff()) return;
      bindTicketsAndForms();

      // Render Tickets list
      const shownT = dTickets.filter(t => tktFilter === 'all' || t.status === tktFilter);
      const emptyMsg = ticketsSchemaErr
        ? `Live Tickets tables aren't set up in Supabase yet (${ticketsSchemaErr}). Copy & Run the latest supabase/setup.sql in Supabase → SQL Editor, then restart the bot!`
        : 'No Discord tickets match this filter yet. Open a ticket in Discord or run /ticket-convert inside an open ticket (then click Refresh)!';
      $('#tkt-list').replaceChildren(...(shownT.length
        ? shownT.map(t => el('button', {
            type: 'button',
            class: `ticket-item${activeTktId === t.channel_id ? ' active' : ''}`,
            onclick: () => { loadTicketDetail(t.channel_id); renderTicketsAndForms(); },
          },
          el('div', { class: 'sub-top' },
            el('b', {}, `#${String(t.ticket_num).padStart(3, '0')} · ${t.opener_name}`),
            pill(t.status === 'open' ? 'approved' : 'suspended', t.status)),
          el('small', {}, `${t.priority && t.priority !== 'normal' ? `${t.priority.charAt(0).toUpperCase()}${t.priority.slice(1)} priority · ` : ''}${t.department} · ${t.claimed_by_name ? `Claimed: ${t.claimed_by_name}` : 'Unclaimed'} · ${ago(t.updated_at || t.created_at)}`)))
        : [el('p', { class: ticketsSchemaErr ? 'note err' : 'empty' }, emptyMsg)]));
      if (activeTktId && shownT.some(t => t.channel_id === activeTktId)) loadTicketDetail(activeTktId);

      // Render Form Builder selector
      const sel = $('#fb-select');
      const curVal = editingFormId && dForms.some(f => f.id === editingFormId) ? editingFormId : (dForms[0]?.id || '');
      sel.replaceChildren(...(dForms.length ? dForms.map(f => el('option', { value: f.id, selected: f.id === curVal }, `${f.title} (${f.id})`)) : [el('option', { value: '' }, 'New form')]));
      if (!document.activeElement || !$('#form-builder').contains(document.activeElement)) {
        if (curVal && editingFormId !== null) {
          editingFormId = curVal;
          fillFormBuilder(dForms.find(f => f.id === curVal));
        } else if (!$('#fb-questions').children.length) {
          fillFormBuilder(null);
        }
      }

      // Render Form Submissions
      const shownSubs = dFormSubs.filter(s => fsubFilter === 'all' || s.status === fsubFilter);
      $('#fsub-count').textContent = `${dFormSubs.filter(s => s.status === 'pending').length} pending · ${dFormSubs.length} total`;
      $('#fsub-list').replaceChildren(...shownSubs.map(s => {
        const fMeta = dForms.find(f => f.id === s.form_id);
        const notesIn = el('textarea', { rows: 2, maxlength: 600, placeholder: 'Decision feedback (DM\'d to applicant on Accept/Deny)' }, s.reviewer_notes || '');
        const decide = status => run(sb.from('discord_form_submissions').update({
          status, reviewer_notes: notesIn.value.trim() || null, reviewed_by: me.id, reviewed_at: new Date().toISOString(), notify_requested: true,
        }).eq('id', s.id), status === 'accepted' ? 'Application accepted! Bot will DM applicant & assign role.' : 'Application denied.');
        const ans = Array.isArray(s.answers) ? s.answers : [];
        return el('article', { class: `sub ${s.status === 'accepted' ? 'approved' : s.status === 'denied' ? 'rejected' : 'pending'}` },
          el('div', { class: 'sub-top' }, pill(s.status === 'accepted' ? 'approved' : s.status === 'denied' ? 'rejected' : 'pending', s.status), el('span', {}, `${fMeta ? fMeta.title : s.form_id} · ${ago(s.created_at)}`)),
          el('h3', {}, s.discord_tag),
          ...ans.map(a => el('p', {}, el('b', {}, `${a.q}: `), a.a)),
          notesIn,
          el('div', { class: 'row-btns' },
            el('button', { type: 'button', class: 'btn btn-ok btn-sm', onclick: () => decide('accepted') }, 'Accept'),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => decide('denied') }, 'Deny')));
      }));
      $('#fsub-empty').hidden = shownSubs.length > 0;
    }

    /* ---------- Founder-only Anonymous Bot Messenger ---------- */
    let bmBound = false;
    function syncBmVisibility() {
      const t = $('#bm-type')?.value || 'role';
      $('#bm-role-wrap').hidden = t !== 'role';
      $('#bm-user-wrap').hidden = t !== 'user';
      $('#bm-drole-wrap').hidden = t !== 'discord_role';
      $('#bm-chan-wrap').hidden = t !== 'channel';
      const isEmbed = ($('#bm-format')?.value || 'plain') === 'embed';
      $('#bm-title-wrap').hidden = !isEmbed;
      $('#bm-color-wrap').hidden = !isEmbed;
    }
    function bindMessenger() {
      if (bmBound) return;
      bmBound = true;
      $('#bm-type').addEventListener('change', syncBmVisibility);
      $('#bm-format').addEventListener('change', syncBmVisibility);
      syncBmVisibility();

      $('#bm-form').addEventListener('submit', e => {
        e.preventDefault();
        if (!isFounder()) return;
        const f = e.currentTarget;
        const note = $('#bm-note');
        const targetType = f.target_type.value;
        const content = f.content.value.trim();
        if (!content) return say(note, 'Write a message first.', true);

        let targetValue = '';
        let targetLabel = '';
        if (targetType === 'role') {
          targetValue = f.role_pick.value;
          targetLabel = f.role_pick.options[f.role_pick.selectedIndex]?.textContent || targetValue;
        } else if (targetType === 'user') {
          const raw = f.user_id_raw.value.trim();
          const picked = f.user_pick.value;
          targetValue = raw || picked;
          if (!/^\d{15,22}$/.test(targetValue)) return say(note, 'Select a linked member or paste a valid Discord User ID.', true);
          const m = team.find(x => x.discord_id === targetValue);
          targetLabel = m ? `${m.username} (${m.discord || targetValue})` : `User ${targetValue}`;
        } else if (targetType === 'discord_role') {
          targetValue = f.discord_role_id.value.trim();
          if (!/^\d{15,22}$/.test(targetValue)) return say(note, 'Paste a valid Discord Role ID (numbers only).', true);
          targetLabel = `Discord Role ${targetValue}`;
        } else if (targetType === 'channel') {
          targetValue = f.channel_id.value.trim();
          if (!/^\d{15,22}$/.test(targetValue)) return say(note, 'Paste a valid Discord Channel ID (numbers only).', true);
          targetLabel = `Channel #${targetValue}`;
        }

        const format = f.format.value;
        const row = {
          target_type: targetType,
          target_value: targetValue,
          target_label: targetLabel,
          format,
          embed_title: format === 'embed' ? (f.embed_title.value.trim() || null) : null,
          embed_color: format === 'embed' ? (f.embed_color.value || '#5865F2') : null,
          content,
        };

        busy($('button[type=submit]', f), async () => {
          const ok = await run(sb.from('discord_bot_messages').insert(row), 'Queued anonymous message for RUSHED Bot!');
          if (ok) {
            f.content.value = '';
            if (f.embed_title) f.embed_title.value = '';
            say(note, `Sending anonymously via RUSHED Bot to ${targetLabel}…`);
            setTimeout(async () => { await loadAll(); renderMessenger(); }, 3500);
          }
        });
      });
    }

    function renderMessenger() {
      if (!isFounder()) return;
      bindMessenger();
      paintBotDot($('#msg-bot-dot'), botStatus);

      // Update live counts on Dashboard Group dropdown
      const linkedApproved = team.filter(m => m.status === 'approved' && m.discord_id);
      const cLearn = linkedApproved.filter(m => m.role === 'learning').length;
      const cScout = linkedApproved.filter(m => m.role === 'scout').length;
      const cStaff = linkedApproved.filter(m => ['scout_lead', 'management'].includes(m.role)).length;
      const roleSel = $('#bm-role-pick');
      const prevRole = roleSel.value || 'learning';
      roleSel.replaceChildren(
        el('option', { value: 'learning' }, `All Learners (${cLearn} linked)`),
        el('option', { value: 'scout' }, `All Scouts (${cScout} linked)`),
        el('option', { value: 'staff' }, `All Staff — Scout Lead & Management (${cStaff} linked)`),
        el('option', { value: 'all' }, `Everyone Linked on Dashboard (${linkedApproved.length} total)`)
      );
      roleSel.value = prevRole;

      // Populate specific user dropdown
      const userSel = $('#bm-user-pick');
      const prevUser = userSel.value || '';
      const sortedMembers = [...linkedApproved].sort((a, b) => a.username.localeCompare(b.username));
      userSel.replaceChildren(
        el('option', { value: '' }, '— Select linked member —'),
        ...sortedMembers.map(m => el('option', { value: m.discord_id }, `${m.username} · ${ROLES[m.role] || m.role}${m.discord ? ` (@${m.discord})` : ''}`))
      );
      if (prevUser) userSel.value = prevUser;

      // Render Founder-only send history
      if (botMsgSchemaErr) {
        $('#bm-history').replaceChildren(el('p', { class: 'note err' }, `Bot Messenger table isn't set up in Supabase yet (${botMsgSchemaErr}). Run the latest supabase/setup.sql in Supabase → SQL Editor!`));
        $('#bm-empty').hidden = true;
        return;
      }
      $('#bm-history').replaceChildren(...dBotMsgs.map(m => el('article', { class: `sub ${m.status === 'done' ? 'approved' : m.status === 'error' ? 'rejected' : 'pending'}` },
        el('div', { class: 'sub-top' },
          pill(m.status === 'done' ? 'approved' : m.status === 'error' ? 'rejected' : 'pending', m.status === 'done' ? `Delivered (${m.sent_count})` : m.status),
          el('span', {}, ago(m.created_at))),
        el('h3', {}, `${m.target_label || m.target_value}${m.format === 'embed' ? ' · Embed' : ''}`),
        m.embed_title ? el('p', {}, el('b', {}, m.embed_title)) : '',
        el('p', { class: 'dossier-text' }, m.content),
        m.result_note ? el('p', { class: 'hint' }, m.result_note) : '',
        el('div', { class: 'row-btns' },
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => run(sb.from('discord_bot_messages').delete().eq('id', m.id), 'Removed from log.') }, 'Delete log')))));
      $('#bm-empty').hidden = dBotMsgs.length > 0;
    }

    /* ---------- Website Manager (Founder-only public site games & groups control center) ---------- */
    const SITE_GAMES_SQL = `create table if not exists public.site_games (
  id          bigint generated always as identity primary key,
  universe_id bigint not null unique,
  place_id    bigint not null,
  name        text not null,
  label       text not null default 'RUSHED',
  url         text not null,
  genre       text,
  thumb_url   text,
  added_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists site_games_created_idx on public.site_games (created_at desc);
alter table public.site_games enable row level security;
drop policy if exists "anyone reads site games" on public.site_games;
drop policy if exists "founders manage site games" on public.site_games;
create policy "anyone reads site games" on public.site_games for select to anon, authenticated using (true);
create policy "founders manage site games" on public.site_games for all to authenticated using (public.is_founder()) with check (public.is_founder());
revoke all on public.site_games from anon, authenticated;
grant select on public.site_games to anon, authenticated;
grant insert, update, delete on public.site_games to authenticated;`;

    const CODE_EXTRA_GAMES = [
      {
        universeId: '10615385321',
        placeId: '94808001424784',
        name: '+1 Ninja Monkey Escape [W2🧑‍💻]',
        label: 'RUSHED',
        url: 'https://www.roblox.com/games/94808001424784/1-Ninja-Monkey-Escape',
      },
      {
        universeId: '9745798212',
        placeId: '139574563597312',
        name: 'Push the Rock',
        label: 'RUSHED',
        url: 'https://www.roblox.com/games/139574563597312/Push-the-Rock',
      },
    ];
    const BUILTIN_GROUP_IDS = new Set(['35022311', '1054269862', '947307338', '336287683']);

    let wmBound = false;
    let wmActiveTab = 'games';
    let sgFilter = 'all';
    let sgSearchQuery = '';
    let sgrSearchQuery = '';
    let sgPreviewGame = null;
    let sgSearchHits = [];
    let sgrPreviewGroup = null;
    let sgrEditingGroup = null;

    let siteGroups = [], siteGroupsErr = null;
    let wmGroupMeta = new Map();       // groupId -> { members, gamesCount, iconUrl, robloxOwner }
    let wmGroupGames = new Map();      // universeId -> { universeId, placeId, name, groupId, groupName, url }
    let wmLiveGames = new Map();       // universeId -> { universeId, placeId, name, genre, playing, visits, thumbUrl, url, creatorName }
    let wmCatalogKey = '';
    let wmCatalogLoading = null;

    const wmChunk = (arr, size) => {
      const out = [];
      for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
      return out;
    };
    const wmFetchJson = async url => {
      try {
        const r = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!r.ok) return null;
        return await r.json();
      } catch {
        return null;
      }
    };
    const groupIdFrom = v => {
      const t = String(v || '').trim();
      const m = t.match(/(?:communities|groups)\/(\d{3,})/i) || t.match(/^(\d{3,})$/);
      return m ? m[1] : null;
    };

    async function wmFetchGamesBatch(uids) {
      const clean = [...new Set(uids.map(String).filter(Boolean))];
      if (!clean.length) return [];
      const out = [];
      for (const batch of wmChunk(clean, 50)) {
        const param = encodeURIComponent(batch.join(','));
        const [det, th, ic] = await Promise.all([
          wmFetchJson(`https://games.roproxy.com/v1/games?universeIds=${param}`),
          wmFetchJson(`https://thumbnails.roproxy.com/v1/games/multiget/thumbnails?universeIds=${param}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false`),
          wmFetchJson(`https://thumbnails.roproxy.com/v1/games/icons?universeIds=${param}&size=256x256&format=Png&isCircular=false`),
        ]);
        const tMap = new Map(((th && th.data) || []).map(x => [String(x.universeId), x.thumbnails?.[0]?.imageUrl || null]));
        const iMap = new Map(((ic && ic.data) || []).map(x => [String(x.targetId), x.imageUrl || null]));
        for (const d of ((det && det.data) || [])) {
          const uid = String(d.id);
          const pid = String(d.rootPlaceId || '');
          const thumbUrl = tMap.get(uid) || iMap.get(uid) || null;
          const rec = {
            universeId: uid,
            placeId: pid,
            name: d.name || 'Untitled',
            genre: d.genre_l2 || d.genre_l1 || d.genre || 'Roblox',
            playing: Number(d.playing) || 0,
            visits: Number(d.visits) || 0,
            thumbUrl,
            url: pid ? `https://www.roblox.com/games/${pid}` : '#',
            creatorName: d.creator ? d.creator.name : null,
          };
          wmLiveGames.set(uid, rec);
          out.push(rec);
        }
      }
      return out;
    }

    async function wmLookupGameInput(raw) {
      const q = String(raw || '').trim();
      if (!q) throw new Error('Enter a Roblox link, Place ID, Universe ID, or game name.');
      const pid = placeId(q);
      const numeric = /^\d{4,}$/.test(q) ? q : null;
      if (pid || numeric) {
        const id = pid || numeric;
        const uRes = await wmFetchJson(`https://apis.roproxy.com/universes/v1/places/${encodeURIComponent(id)}/universe`);
        const candidateUids = [];
        if (uRes && uRes.universeId) candidateUids.push(String(uRes.universeId));
        if (!candidateUids.includes(String(id))) candidateUids.push(String(id));
        for (const uid of candidateUids) {
          const found = await wmFetchGamesBatch([uid]);
          if (found.length) return { mode: 'single', game: found[0] };
        }
        throw new Error('Could not find a Roblox game for that link, Place ID, or Universe ID.');
      }

      const sessionId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now());
      const res = await wmFetchJson(`https://apis.roproxy.com/search-api/omni-search?searchQuery=${encodeURIComponent(q)}&sessionId=${encodeURIComponent(sessionId)}&pageType=all`);
      if (!res) throw new Error('Roblox search did not respond. Try pasting a game link, Place ID, or Universe ID.');
      const uids = [...new Set(
        (res.searchResults || [])
          .flatMap(s => s.contents || [])
          .filter(c => c.contentType === 'Game' && c.universeId && !c.isSponsored)
          .map(c => String(c.universeId))
      )].slice(0, 8);
      if (!uids.length) throw new Error(`No Roblox games found for "${q}".`);
      const hits = await wmFetchGamesBatch(uids);
      if (!hits.length) throw new Error(`Could not load game details for "${q}".`);
      return { mode: 'search', results: hits };
    }

    async function fetchRobloxGroupForSite(gid) {
      const [info, icon, grpGames] = await Promise.all([
        wmFetchJson(`https://groups.roproxy.com/v1/groups/${encodeURIComponent(gid)}`),
        wmFetchJson(`https://thumbnails.roproxy.com/v1/groups/icons?groupIds=${encodeURIComponent(gid)}&size=150x150&format=Png&isCircular=false`),
        wmFetchJson(`https://games.roproxy.com/v2/groups/${encodeURIComponent(gid)}/games?accessFilter=Public&limit=50&sortOrder=Desc`),
      ]);
      if (!info || !info.id) throw new Error('Could not find that Roblox group. Check the link or ID.');
      return {
        group_id: Number(info.id),
        name: info.name || `Group ${info.id}`,
        url: `https://www.roblox.com/communities/${info.id}`,
        icon_url: (icon?.data?.[0]?.imageUrl && /^https:\/\//i.test(icon.data[0].imageUrl)) ? icon.data[0].imageUrl : null,
        members: typeof info.memberCount === 'number' ? info.memberCount : null,
        robloxOwner: info.owner ? info.owner.username : null,
        robloxDesc: (info.description || '').trim(),
        games: (grpGames?.data || []).length,
      };
    }

    async function loadSiteGroups() {
      const r = await sb.from('site_groups').select('*').order('created_at', { ascending: true });
      siteGroupsErr = r.error ? r.error.message : null;
      siteGroups = r.error ? [] : (r.data || []);
    }

    async function wmLoadCatalog(force = false) {
      const key = [
        siteGroups.map(g => g.group_id).join(','),
        siteGames.map(g => g.universe_id).join(','),
        hiddenSiteGames.map(g => g.universe_id).join(','),
      ].join('|');
      if (!force && wmCatalogKey === key) return;
      if (wmCatalogLoading) return wmCatalogLoading;

      wmCatalogLoading = (async () => {
        const hint = $('#wm-sync-hint');
        if (hint) hint.textContent = 'Loading live Roblox catalog…';
        try {
          const gids = siteGroups.map(g => String(g.group_id));
          const iconMap = new Map();
          for (const batch of wmChunk(gids, 100)) {
            const ic = await wmFetchJson(`https://thumbnails.roproxy.com/v1/groups/icons?groupIds=${encodeURIComponent(batch.join(','))}&size=150x150&format=Png&isCircular=false`);
            for (const item of ((ic && ic.data) || [])) {
              if (item?.targetId && item?.imageUrl && /^https:\/\//i.test(item.imageUrl)) {
                iconMap.set(String(item.targetId), item.imageUrl);
              }
            }
          }

          const nextGroupGames = new Map();
          const allUids = new Set([
            ...CODE_EXTRA_GAMES.map(x => String(x.universeId)),
            ...siteGames.map(x => String(x.universe_id)),
            ...hiddenSiteGames.map(x => String(x.universe_id)),
          ]);

          for (let i = 0; i < siteGroups.length; i++) {
            const grp = siteGroups[i];
            const gid = String(grp.group_id);
            const [gInfo, gGames] = await Promise.all([
              wmFetchJson(`https://groups.roproxy.com/v1/groups/${encodeURIComponent(gid)}`),
              wmFetchJson(`https://games.roproxy.com/v2/groups/${encodeURIComponent(gid)}/games?accessFilter=Public&limit=50&sortOrder=Desc`),
            ]);
            const rawGames = (gGames && Array.isArray(gGames.data)) ? gGames.data : [];
            wmGroupMeta.set(gid, {
              members: typeof gInfo?.memberCount === 'number' ? gInfo.memberCount : null,
              gamesCount: rawGames.length,
              iconUrl: iconMap.get(gid) || (/^https:\/\//i.test(grp.icon_url || '') ? grp.icon_url : null),
              robloxOwner: gInfo?.owner?.username || null,
            });
            for (const rg of rawGames) {
              const uid = String(rg.id || '');
              if (!uid) continue;
              allUids.add(uid);
              if (!nextGroupGames.has(uid)) {
                const rootPid = rg.rootPlace?.id ? String(rg.rootPlace.id) : '';
                nextGroupGames.set(uid, {
                  universeId: uid,
                  placeId: rootPid,
                  name: rg.name || 'Untitled',
                  groupId: gid,
                  groupName: gInfo?.name || grp.name || `Group #${gid}`,
                  url: rootPid ? `https://www.roblox.com/games/${rootPid}` : `https://www.roblox.com/communities/${gid}`,
                });
              }
            }
          }
          wmGroupGames = nextGroupGames;
          await wmFetchGamesBatch([...allUids]);
          wmCatalogKey = key;
          if (hint) hint.textContent = `Synced with Supabase & Roblox · ${siteGroups.length} groups`;
        } finally {
          wmCatalogLoading = null;
        }
      })();
      await wmCatalogLoading;
    }

    function wmBuildUnifiedGames() {
      const activeDbMap = new Map(siteGames.map(r => [String(r.universe_id), r]));
      const hiddenDbMap = new Map(hiddenSiteGames.map(r => [String(r.universe_id), r]));
      const codeMap = new Map(CODE_EXTRA_GAMES.map(x => [String(x.universeId), x]));

      const allUids = new Set([
        ...activeDbMap.keys(),
        ...codeMap.keys(),
        ...wmGroupGames.keys(),
        ...hiddenDbMap.keys(),
      ]);

      const items = [];
      for (const uid of allUids) {
        const dbRow = activeDbMap.get(uid) || null;
        const hiddenRow = hiddenDbMap.get(uid) || null;
        const codeEntry = codeMap.get(uid) || null;
        const groupEntry = wmGroupGames.get(uid) || null;
        const live = wmLiveGames.get(uid) || null;

        const isHidden = !!hiddenRow;
        const isCode = !!codeEntry;
        const isGroup = !!groupEntry;
        const isDashboard = !!dbRow;
        const isDashboardOnly = isDashboard && !isCode && !isGroup;

        let source = 'group';
        if (isHidden) source = 'hidden';
        else if (isDashboard) source = 'dashboard';
        else if (isCode) source = 'code';
        else if (isGroup) source = 'group';

        const baseOrigin = isCode ? 'Code' : isGroup ? `Group · ${groupEntry.groupName}` : isDashboard ? 'Dashboard' : 'Site';
        const placeIdVal = (live && live.placeId) || (dbRow && String(dbRow.place_id || '')) || (hiddenRow && String(hiddenRow.place_id || '')) || (codeEntry && codeEntry.placeId) || (groupEntry && groupEntry.placeId) || '';
        const urlVal = (live && live.url && live.url !== '#')
          ? live.url
          : (dbRow && /^https:\/\//i.test(dbRow.url || '') ? dbRow.url
            : hiddenRow && /^https:\/\//i.test(hiddenRow.url || '') ? hiddenRow.url
            : codeEntry && codeEntry.url ? codeEntry.url
            : placeIdVal ? `https://www.roblox.com/games/${placeIdVal}` : '#');

        items.push({
          universeId: uid,
          placeId: placeIdVal,
          name: (live && live.name) || (dbRow && dbRow.name) || (hiddenRow && hiddenRow.name) || (codeEntry && codeEntry.name) || (groupEntry && groupEntry.name) || `Game #${uid}`,
          label: (dbRow && dbRow.label) || (codeEntry && codeEntry.label) || (groupEntry && groupEntry.groupName) || 'RUSHED',
          genre: (live && live.genre) || (dbRow && dbRow.genre) || (hiddenRow && hiddenRow.genre) || 'Roblox',
          thumbUrl: (live && live.thumbUrl) || (dbRow && dbRow.thumb_url) || (hiddenRow && hiddenRow.thumb_url) || null,
          url: urlVal,
          playing: live ? live.playing : null,
          visits: live ? live.visits : null,
          source,
          baseOrigin,
          isHidden,
          isCode,
          isGroup,
          isDashboard,
          isDashboardOnly,
          groupId: groupEntry ? groupEntry.groupId : null,
          groupName: groupEntry ? groupEntry.groupName : null,
          dbRow,
          hiddenRow,
          createdAt: (dbRow && dbRow.created_at) || (hiddenRow && hiddenRow.created_at) || null,
        });
      }

      return items.sort((a, b) => {
        if (a.isHidden !== b.isHidden) return a.isHidden ? 1 : -1;
        const pDiff = (b.playing ?? -1) - (a.playing ?? -1);
        if (pDiff !== 0) return pDiff;
        const vDiff = (b.visits ?? -1) - (a.visits ?? -1);
        if (vDiff !== 0) return vDiff;
        return a.name.localeCompare(b.name);
      });
    }

    function paintWmStats(catalog) {
      const items = catalog || wmBuildUnifiedGames();
      const liveGames = items.filter(x => !x.isHidden);
      const setTxt = (sel, val) => { const n = $(sel); if (n) n.textContent = String(val); };
      setTxt('#wm-st-groups', siteGroups.length);
      setTxt('#wm-st-live-games', liveGames.length);
      setTxt('#wm-st-dash-games', siteGames.length);
      setTxt('#wm-st-hidden-games', hiddenSiteGames.length);
      setTxt('#wm-tab-cnt-games', liveGames.length);
      setTxt('#wm-tab-cnt-groups', siteGroups.length);
    }

    function setWmTab(tab) {
      wmActiveTab = tab === 'groups' || tab === 'partners' ? tab : 'games';
      $$('#wm-tabs button[data-wm-tab]').forEach(btn => {
        const on = btn.dataset.wmTab === wmActiveTab;
        btn.setAttribute('aria-pressed', String(on));
        btn.setAttribute('aria-selected', String(on));
      });
      $$('[data-wm-panel]').forEach(p => { p.hidden = p.dataset.wmPanel !== wmActiveTab; });
    }

    async function wmPublishGame(gameInfo, rawLabel) {
      const note = $('#sg-note');
      let label = String(rawLabel || '').trim() || 'RUSHED';
      if (label === HIDDEN_GAME_LABEL) label = 'RUSHED';
      const row = {
        universe_id: Number(gameInfo.universeId),
        place_id: Number(gameInfo.placeId || 0),
        name: (gameInfo.name || 'Untitled').slice(0, 120),
        label: label.slice(0, 40),
        url: /^https:\/\//i.test(gameInfo.url || '') ? gameInfo.url : `https://www.roblox.com/games/${gameInfo.placeId || ''}`,
        genre: (gameInfo.genre || 'Roblox').slice(0, 60),
        thumb_url: /^https:\/\//i.test(gameInfo.thumbUrl || '') ? gameInfo.thumbUrl : null,
      };
      const ok = await run(
        sb.from('site_games').upsert(row, { onConflict: 'universe_id' }),
        `Published "${row.name}" to the website!`
      );
      if (ok) {
        sgPreviewGame = null;
        sgSearchHits = [];
        const qIn = $('#sg-query');
        if (qIn) qIn.value = '';
        paintSgPreview();
        say(note, `Published "${row.name}"! It goes live on the RUSHED website within 15 seconds.`);
      }
      return ok;
    }

    async function wmRemoveGame(item) {
      const msg = item.isDashboardOnly
        ? `Remove "${item.name}" from the website?`
        : `Hide "${item.name}" from the website? (${item.baseOrigin} — you can restore it in 1 click anytime from the Hidden filter.)`;
      if (!confirm(msg)) return;
      if (item.isDashboardOnly && item.dbRow) {
        await run(sb.from('site_games').delete().eq('id', item.dbRow.id), `Removed "${item.name}" from the website.`);
      } else {
        const row = {
          universe_id: Number(item.universeId),
          place_id: Number(item.placeId || 0),
          name: (item.name || 'Untitled').slice(0, 120),
          label: HIDDEN_GAME_LABEL,
          url: /^https:\/\//i.test(item.url || '') ? item.url : `https://www.roblox.com/games/${item.placeId || ''}`,
          genre: (item.genre || 'Roblox').slice(0, 60),
          thumb_url: /^https:\/\//i.test(item.thumbUrl || '') ? item.thumbUrl : null,
        };
        await run(sb.from('site_games').upsert(row, { onConflict: 'universe_id' }), `Hidden "${item.name}" from the website. Restore anytime under Hidden.`);
      }
    }

    async function wmRestoreGame(item) {
      if (!item.hiddenRow) return;
      if (item.isCode || item.isGroup) {
        await run(sb.from('site_games').delete().eq('id', item.hiddenRow.id), `Restored "${item.name}" back to the website!`);
      } else {
        await run(sb.from('site_games').update({ label: 'RUSHED' }).eq('id', item.hiddenRow.id), `Restored "${item.name}" back to the website!`);
      }
    }

    function paintSgPreview() {
      const box = $('#sg-preview');
      const clearBtn = $('#sg-clear-btn');
      const qVal = ($('#sg-query')?.value || '').trim();
      if (clearBtn) clearBtn.hidden = !qVal && !sgPreviewGame && !sgSearchHits.length;
      if (!box) return;

      if (sgPreviewGame) {
        const g = sgPreviewGame;
        const alreadyHidden = hiddenSiteGames.some(x => String(x.universe_id) === String(g.universeId));
        const alreadyActive = siteGames.some(x => String(x.universe_id) === String(g.universeId));
        box.hidden = false;
        box.replaceChildren(
          el('div', { class: 'wm-preview-card' },
            g.thumbUrl && /^https:\/\//i.test(g.thumbUrl)
              ? el('img', { class: 'wm-preview-thumb', src: g.thumbUrl, alt: g.name })
              : el('div', { class: 'wm-preview-thumb', style: 'display:grid;place-items:center;font-size:11px;color:var(--faint)' }, 'No thumb'),
            el('div', { class: 'wm-preview-body' },
              el('div', { class: 'row-btns', style: 'align-items:center;gap:6px' },
                el('b', {}, g.name),
                alreadyHidden ? pill('src-hidden', 'Currently Hidden') : alreadyActive ? pill('src-dashboard', 'Already in Dashboard') : pill('approved', 'Ready to Publish')),
              el('div', { class: 'wm-meta' },
                el('span', {}, el('b', {}, fmt(g.playing)), ' Playing'),
                el('span', {}, el('b', {}, fmt(g.visits)), ' Visits'),
                el('span', {}, g.genre || 'Roblox'),
                g.creatorName ? el('span', {}, `by ${g.creatorName}`) : ''),
              el('span', { class: 'hint' }, `Place #${g.placeId || '—'} · Universe #${g.universeId}`)),
            el('div', { class: 'row-btns' },
              el('button', {
                type: 'button',
                class: 'btn btn-red btn-sm',
                onclick: ev => busy(ev.currentTarget, () => wmPublishGame(g, $('#sg-label')?.value))
              }, alreadyHidden ? 'Restore & publish' : 'Publish to site'),
              el('a', { class: 'btn btn-ghost btn-sm', href: g.url, target: '_blank', rel: 'noopener noreferrer' }, 'Roblox')))
        );
        return;
      }

      if (sgSearchHits.length) {
        box.hidden = false;
        box.replaceChildren(
          el('div', { class: 'box-head' },
            el('b', {}, `Roblox Search Results (${sgSearchHits.length})`),
            el('span', { class: 'hint' }, 'Pick a game to preview or add directly')),
          el('div', { class: 'wm-search-list' },
            sgSearchHits.map(g => el('div', { class: 'wm-pick-row' },
              g.thumbUrl && /^https:\/\//i.test(g.thumbUrl)
                ? el('img', { src: g.thumbUrl, alt: g.name, loading: 'lazy' })
                : '',
              el('div', { class: 'wm-pick-info' },
                el('b', {}, g.name),
                el('small', {}, `${fmt(g.playing)} playing · ${fmt(g.visits)} visits · ${g.genre || 'Roblox'}${g.creatorName ? ` · by ${g.creatorName}` : ''}`)),
              el('div', { class: 'row-btns' },
                el('button', {
                  type: 'button',
                  class: 'btn btn-ghost btn-sm',
                  onclick: () => { sgPreviewGame = g; sgSearchHits = []; paintSgPreview(); }
                }, 'Preview'),
                el('button', {
                  type: 'button',
                  class: 'btn btn-red btn-sm',
                  onclick: ev => busy(ev.currentTarget, () => wmPublishGame(g, $('#sg-label')?.value))
                }, 'Add')))))
        );
        return;
      }

      box.hidden = true;
      box.replaceChildren();
    }

    function paintSgrPreview() {
      const box = $('#sgr-preview');
      if (!box) return;
      if (!sgrPreviewGroup) {
        box.hidden = true;
        box.replaceChildren();
        return;
      }
      const g = sgrPreviewGroup;
      const exists = siteGroups.some(x => String(x.group_id) === String(g.group_id));
      box.hidden = false;
      box.replaceChildren(
        el('div', { class: 'wm-preview-card' },
          g.icon_url && /^https:\/\//i.test(g.icon_url)
            ? el('img', { class: 'wm-group-icon', src: g.icon_url, alt: g.name })
            : el('div', { class: 'wm-group-fallback' }, (g.name || '?').charAt(0).toUpperCase()),
          el('div', { class: 'wm-preview-body' },
            el('div', { class: 'row-btns', style: 'align-items:center;gap:6px' },
              el('b', {}, g.name),
              pill(exists ? 'talking' : 'approved', exists ? 'Already on site (will update)' : 'New group')),
            el('div', { class: 'wm-meta' },
              el('span', {}, `Group #${g.group_id}`),
              g.members != null ? el('span', {}, el('b', {}, Number(g.members).toLocaleString()), ' Members') : '',
              g.games != null ? el('span', {}, el('b', {}, g.games), ` Public ${g.games === 1 ? 'Game' : 'Games'}`) : '',
              g.robloxOwner ? el('span', {}, `Owner: @${g.robloxOwner}`) : ''),
            g.robloxDesc ? el('p', { class: 'wm-group-desc' }, g.robloxDesc) : ''))
      );
    }

    function sgrResetEdit() {
      sgrEditingGroup = null;
      sgrPreviewGroup = null;
      const form = $('#sgr-form');
      if (form) form.reset();
      if ($('#sgr-form-title')) $('#sgr-form-title').textContent = 'Add a Group to the Website';
      if ($('#sgr-form-hint')) $('#sgr-form-hint').textContent = 'Live preview · Founder only';
      if ($('#sgr-submit-btn')) $('#sgr-submit-btn').textContent = 'Add group to site';
      if ($('#sgr-cancel-edit')) $('#sgr-cancel-edit').hidden = true;
      paintSgrPreview();
    }

    async function wmStartEditGroup(g) {
      sgrEditingGroup = g;
      const form = $('#sgr-form');
      if (!form) return;
      setWmTab('groups');
      form.link.value = g.url || `https://www.roblox.com/communities/${g.group_id}`;
      form.owner.value = g.owner || '';
      form.description.value = g.description || '';
      if ($('#sgr-form-title')) $('#sgr-form-title').textContent = `Edit Group — ${g.name}`;
      if ($('#sgr-form-hint')) $('#sgr-form-hint').textContent = `Editing Group #${g.group_id}`;
      if ($('#sgr-submit-btn')) $('#sgr-submit-btn').textContent = 'Save group changes';
      if ($('#sgr-cancel-edit')) $('#sgr-cancel-edit').hidden = false;
      const meta = wmGroupMeta.get(String(g.group_id));
      sgrPreviewGroup = {
        group_id: Number(g.group_id),
        name: g.name,
        url: g.url,
        icon_url: (meta && meta.iconUrl) || g.icon_url || null,
        members: meta ? meta.members : null,
        games: meta ? meta.gamesCount : null,
        robloxOwner: meta ? meta.robloxOwner : g.owner || null,
        robloxDesc: g.description || '',
      };
      paintSgrPreview();
      say($('#sgr-note'), `Editing "${g.name}". Update Lead or Description and click SAVE GROUP CHANGES.`);
      form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    async function wmRefreshAllGroupLogos(btn) {
      const note = $('#sgr-logos-note');
      if (!siteGroups.length) {
        if (note) { note.hidden = false; say(note, 'No groups in site_groups to refresh.', true); }
        return;
      }
      await busy(btn, async () => {
        if (note) { note.hidden = false; say(note, `Fetching fresh Roblox logos for ${siteGroups.length} groups…`); }
        const gids = siteGroups.map(g => String(g.group_id));
        const iconMap = new Map();
        for (const batch of wmChunk(gids, 100)) {
          const ic = await wmFetchJson(`https://thumbnails.roproxy.com/v1/groups/icons?groupIds=${encodeURIComponent(batch.join(','))}&size=150x150&format=Png&isCircular=false`);
          for (const item of ((ic && ic.data) || [])) {
            if (item?.targetId && item?.imageUrl && /^https:\/\//i.test(item.imageUrl)) {
              iconMap.set(String(item.targetId), item.imageUrl);
            }
          }
        }
        let saved = 0, failed = 0;
        for (const g of siteGroups) {
          const freshUrl = iconMap.get(String(g.group_id));
          if (!freshUrl) continue;
          const { error } = await sb.from('site_groups').update({ icon_url: freshUrl }).eq('id', g.id);
          if (error) failed++;
          else saved++;
        }
        await loadSiteGroups();
        for (const [gid, url] of iconMap.entries()) {
          const cur = wmGroupMeta.get(gid) || {};
          wmGroupMeta.set(gid, { ...cur, iconUrl: url });
        }
        paintSiteGroups();
        const msg = failed
          ? `Saved ${saved}/${siteGroups.length} group logos (${failed} failed).`
          : `Refreshed & saved ${saved}/${siteGroups.length} group logos to Supabase!`;
        if (note) say(note, msg, failed > 0);
        toast(msg, failed > 0);
      });
    }

    function bindWebsiteManager() {
      if (wmBound) return;
      wmBound = true;
      bindSitePartners();

      // Sub-tab switching
      $$('#wm-tabs button[data-wm-tab]').forEach(btn => {
        btn.addEventListener('click', () => setWmTab(btn.dataset.wmTab));
      });

      // Games tab: Add Game search/preview & submit
      const sgForm = $('#sg-form');
      const sgQuery = $('#sg-query');
      const sgLookupBtn = $('#sg-lookup-btn');
      const sgClearBtn = $('#sg-clear-btn');
      const sgNote = $('#sg-note');

      const runGameLookup = async triggerBtn => {
        const raw = (sgQuery?.value || '').trim();
        if (!raw) return say(sgNote, 'Paste a Roblox game link, Place ID, Universe ID, or type a game name.', true);
        await busy(triggerBtn, async () => {
          try {
            say(sgNote, 'Searching Roblox via RoProxy…');
            sgPreviewGame = null;
            sgSearchHits = [];
            const res = await wmLookupGameInput(raw);
            if (res.mode === 'single') {
              sgPreviewGame = res.game;
              say(sgNote, `Found "${res.game.name}". Confirm badge label and click PUBLISH TO SITE.`);
            } else {
              sgSearchHits = res.results;
              say(sgNote, `Found ${res.results.length} matching Roblox ${res.results.length === 1 ? 'game' : 'games'}. Pick one below.`);
            }
            paintSgPreview();
          } catch (err) {
            sgPreviewGame = null;
            sgSearchHits = [];
            paintSgPreview();
            say(sgNote, err?.message || 'Could not look up that game on Roblox.', true);
          }
        });
      };

      if (sgLookupBtn) sgLookupBtn.addEventListener('click', () => runGameLookup(sgLookupBtn));
      if (sgClearBtn) sgClearBtn.addEventListener('click', () => {
        if (sgQuery) sgQuery.value = '';
        sgPreviewGame = null;
        sgSearchHits = [];
        say(sgNote, '');
        paintSgPreview();
      });
      if (sgQuery) sgQuery.addEventListener('input', () => {
        sgPreviewGame = null;
        if (sgClearBtn) sgClearBtn.hidden = !sgQuery.value.trim() && !sgSearchHits.length;
      });
      if (sgForm) sgForm.addEventListener('submit', e => {
        e.preventDefault();
        if (!isFounder()) return;
        const submitBtn = $('#sg-submit-btn');
        const label = ($('#sg-label')?.value || '').trim() || 'RUSHED';
        if (sgPreviewGame) {
          busy(submitBtn, () => wmPublishGame(sgPreviewGame, label));
          return;
        }
        const raw = (sgQuery?.value || '').trim();
        if (!raw) return say(sgNote, 'Enter a Roblox link, Place ID, Universe ID, or game name first.', true);
        const isIdOrLink = !!(placeId(raw) || /^\d{4,}$/.test(raw));
        if (!isIdOrLink) {
          runGameLookup(sgLookupBtn || submitBtn);
          return;
        }
        busy(submitBtn, async () => {
          try {
            say(sgNote, 'Looking up game on Roblox…');
            const res = await wmLookupGameInput(raw);
            if (res.mode === 'single') {
              await wmPublishGame(res.game, label);
            } else {
              sgSearchHits = res.results;
              paintSgPreview();
              say(sgNote, `Found ${res.results.length} games — press Add on the right one.`);
            }
          } catch (err) {
            say(sgNote, err?.message || 'Could not add that game. Check the link and try again.', true);
          }
        });
      });

      // Games tab: catalog search, filter chips & refresh
      const sgCatSearch = $('#sg-catalog-search');
      if (sgCatSearch) sgCatSearch.addEventListener('input', () => {
        sgSearchQuery = sgCatSearch.value.trim().toLowerCase();
        paintSiteGames();
      });
      $$('#sg-filter-chips button[data-sg-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
          sgFilter = btn.dataset.sgFilter;
          $$('#sg-filter-chips button[data-sg-filter]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
          paintSiteGames();
        });
      });
      const sgRefreshBtn = $('#sg-refresh-catalog');
      if (sgRefreshBtn) sgRefreshBtn.addEventListener('click', () => busy(sgRefreshBtn, async () => {
        await loadAll();
        await loadSiteGroups();
        await wmLoadCatalog(true);
        paintSiteGames();
        paintSiteGroups();
        toast('Website catalog refreshed from Roblox & Supabase.');
      }));

      // Groups tab: Add/Edit Group preview, submit, cancel, search & logo refresh
      const sgrForm = $('#sgr-form');
      const sgrPreviewBtn = $('#sgr-preview-btn');
      const sgrCancelBtn = $('#sgr-cancel-edit');
      const sgrNote = $('#sgr-note');

      if (sgrPreviewBtn) sgrPreviewBtn.addEventListener('click', () => {
        const gid = groupIdFrom(sgrForm?.link?.value);
        if (!gid) return say(sgrNote, 'Paste a Roblox group link (roblox.com/communities/…) or numeric Group ID.', true);
        busy(sgrPreviewBtn, async () => {
          try {
            say(sgrNote, 'Fetching group preview from Roblox…');
            sgrPreviewGroup = await fetchRobloxGroupForSite(gid);
            paintSgrPreview();
            say(sgrNote, `Loaded "${sgrPreviewGroup.name}" (${sgrPreviewGroup.games} public ${sgrPreviewGroup.games === 1 ? 'game' : 'games'}).`);
          } catch (err) {
            sgrPreviewGroup = null;
            paintSgrPreview();
            say(sgrNote, err?.message || 'Could not preview that group.', true);
          }
        });
      });

      if (sgrCancelBtn) sgrCancelBtn.addEventListener('click', () => {
        sgrResetEdit();
        say(sgrNote, '');
      });

      if (sgrForm) sgrForm.addEventListener('submit', e => {
        e.preventDefault();
        if (!isFounder()) return;
        const gid = groupIdFrom(sgrForm.link.value);
        if (!gid) return say(sgrNote, 'Paste a Roblox group link (roblox.com/communities/…) or the numeric Group ID.', true);
        busy($('#sgr-submit-btn'), async () => {
          try {
            say(sgrNote, 'Looking up group on Roblox…');
            let info;
            try {
              info = await fetchRobloxGroupForSite(gid);
            } catch (lookupErr) {
              const existing = siteGroups.find(x => String(x.group_id) === String(gid));
              if (!existing) throw lookupErr;
              info = {
                group_id: Number(existing.group_id),
                name: existing.name,
                url: existing.url || `https://www.roblox.com/communities/${gid}`,
                icon_url: existing.icon_url || null,
                games: wmGroupMeta.get(String(gid))?.gamesCount ?? 0,
              };
            }
            const existing = siteGroups.find(x => String(x.group_id) === String(gid));
            const row = {
              group_id: info.group_id,
              name: info.name,
              url: info.url,
              icon_url: info.icon_url || (existing && existing.icon_url) || null,
              owner: sgrForm.owner.value.trim() || null,
              description: sgrForm.description.value.trim() || null,
            };
            const { error } = await sb.from('site_groups').upsert(row, { onConflict: 'group_id' });
            if (error) return say(sgrNote, friendly(error), true);
            const wasEditing = !!sgrEditingGroup;
            sgrResetEdit();
            const okMsg = wasEditing
              ? `Saved changes for "${info.name}". Live site updates within 15 seconds.`
              : `Added "${info.name}" (${info.games} public ${info.games === 1 ? 'game' : 'games'}). Live site updates within 15 seconds.`;
            say(sgrNote, okMsg);
            toast(wasEditing ? `Updated "${info.name}".` : `Added "${info.name}" to the website.`);
            await loadSiteGroups();
            wmCatalogKey = '';
            await wmLoadCatalog(true);
            paintSiteGroups();
            paintSiteGames();
          } catch (err) {
            say(sgrNote, err?.message || 'Could not save that group. Check the link and try again.', true);
          }
        });
      });

      const sgrSearch = $('#sgr-search');
      if (sgrSearch) sgrSearch.addEventListener('input', () => {
        sgrSearchQuery = sgrSearch.value.trim().toLowerCase();
        paintSiteGroups();
      });

      const sgrRefreshLogosBtn = $('#sgr-refresh-logos');
      if (sgrRefreshLogosBtn) sgrRefreshLogosBtn.addEventListener('click', () => wmRefreshAllGroupLogos(sgrRefreshLogosBtn));
    }

    function paintSiteGames() {
      const list = $('#sg-list');
      const empty = $('#sg-empty');
      const count = $('#sg-count');
      if (!list) return;

      if (siteGamesSchemaErr) {
        if (count) count.textContent = 'Setup required';
        list.replaceChildren(
          el('div', { class: 'sub pending' },
            el('p', { class: 'note err' }, `The site_games table isn't created in Supabase yet (${siteGamesSchemaErr}). Run the SQL below once in Supabase → SQL Editor (it is also in supabase/setup.sql).`),
            el('div', { class: 'row-btns' },
              el('button', {
                type: 'button',
                class: 'btn btn-discord btn-sm',
                onclick: async ev => {
                  try {
                    await navigator.clipboard.writeText(SITE_GAMES_SQL);
                    ev.currentTarget.textContent = 'SQL copied';
                    setTimeout(() => { ev.currentTarget.textContent = 'Copy setup SQL'; }, 2000);
                  } catch { toast('Copy failed — run supabase/setup.sql from the repo.', true); }
                }
              }, 'Copy setup SQL')))
        );
        if (empty) empty.hidden = true;
        return;
      }

      const catalog = wmBuildUnifiedGames();
      paintWmStats(catalog);

      // Update source chip counts
      const counts = {
        all: catalog.length,
        dashboard: catalog.filter(x => !x.isHidden && x.source === 'dashboard').length,
        code: catalog.filter(x => !x.isHidden && x.isCode).length,
        group: catalog.filter(x => !x.isHidden && x.isGroup).length,
        hidden: catalog.filter(x => x.isHidden).length,
      };
      const chipLabels = { all: 'All', dashboard: 'Dashboard', code: 'Code', group: 'From Groups', hidden: 'Hidden' };
      $$('#sg-filter-chips button[data-sg-filter]').forEach(btn => {
        const key = btn.dataset.sgFilter;
        btn.textContent = `${chipLabels[key] || key} (${counts[key] ?? 0})`;
      });

      const filtered = catalog.filter(g => {
        if (sgFilter === 'dashboard' && (g.isHidden || g.source !== 'dashboard')) return false;
        if (sgFilter === 'code' && (g.isHidden || !g.isCode)) return false;
        if (sgFilter === 'group' && (g.isHidden || !g.isGroup)) return false;
        if (sgFilter === 'hidden' && !g.isHidden) return false;
        if (sgSearchQuery) {
          const hay = `${g.name} ${g.universeId} ${g.placeId} ${g.genre} ${g.label} ${g.groupName || ''} ${g.baseOrigin}`.toLowerCase();
          if (!hay.includes(sgSearchQuery)) return false;
        }
        return true;
      });

      if (count) count.textContent = `${filtered.length} of ${catalog.length} ${catalog.length === 1 ? 'game' : 'games'}`;

      list.replaceChildren(...filtered.map(g => {
        const href = /^https:\/\//i.test(g.url || '') ? g.url : `https://www.roblox.com/games/${g.placeId}`;
        const pillCls = g.isHidden ? 'src-hidden' : g.source === 'dashboard' ? 'src-dashboard' : g.source === 'code' ? 'src-code' : 'src-group';
        const pillTxt = g.isHidden ? `Hidden · ${g.baseOrigin}` : g.source === 'dashboard' ? `Dashboard · ${g.label}` : g.source === 'code' ? 'Code' : (g.groupName || 'Group');
        return el('article', { class: `wm-card${g.isHidden ? ' is-hidden' : ''}` },
          el('div', { class: 'wm-card-top' },
            pill(pillCls, pillTxt),
            el('span', { class: 'hint' }, g.genre || 'Roblox')),
          el('div', { class: 'wm-card-thumb' },
            g.thumbUrl && /^https:\/\//i.test(g.thumbUrl)
              ? el('img', { src: g.thumbUrl, alt: g.name, loading: 'lazy' })
              : g.name),
          el('h3', {}, g.name),
          el('div', { class: 'wm-meta' },
            g.playing != null ? el('span', {}, el('b', {}, fmt(g.playing)), ' Playing') : '',
            g.visits != null ? el('span', {}, el('b', {}, fmt(g.visits)), ' Visits') : '',
            el('span', {}, `Universe #${g.universeId}`),
            g.placeId ? el('span', {}, `Place #${g.placeId}`) : ''),
          el('div', { class: 'row-btns' },
            el('a', { class: 'btn btn-ghost btn-sm', href, target: '_blank', rel: 'noopener noreferrer' }, 'Open on Roblox'),
            g.isHidden
              ? el('button', {
                  type: 'button',
                  class: 'btn btn-ok btn-sm',
                  onclick: ev => busy(ev.currentTarget, () => wmRestoreGame(g))
                }, 'Restore to site')
              : el('button', {
                  type: 'button',
                  class: 'btn btn-danger btn-sm',
                  onclick: ev => busy(ev.currentTarget, () => wmRemoveGame(g))
                }, 'Remove from site'))
        );
      }));

      if (empty) {
        empty.hidden = filtered.length > 0;
        empty.textContent = sgFilter === 'hidden'
          ? 'No hidden games right now.'
          : 'No games match this filter.';
      }
    }

    function paintSiteGroups() {
      const list = $('#sgr-list'), empty = $('#sgr-empty'), count = $('#sgr-count');
      if (!list) return;
      paintWmStats();

      if (siteGroupsErr) {
        if (count) count.textContent = 'Setup required';
        list.replaceChildren(el('p', { class: 'note err' }, `The site_groups table isn't set up in Supabase yet (${siteGroupsErr}). Run supabase/setup.sql in Supabase → SQL Editor.`));
        if (empty) empty.hidden = true;
        return;
      }

      const filtered = siteGroups.filter(g => {
        if (!sgrSearchQuery) return true;
        const meta = wmGroupMeta.get(String(g.group_id));
        const hay = `${g.name} ${g.group_id} ${g.owner || ''} ${meta?.robloxOwner || ''} ${g.description || ''}`.toLowerCase();
        return hay.includes(sgrSearchQuery);
      });

      if (count) count.textContent = `${filtered.length} of ${siteGroups.length} ${siteGroups.length === 1 ? 'group' : 'groups'}`;

      list.replaceChildren(...filtered.map(g => {
        const gid = String(g.group_id);
        const href = /^https:\/\//i.test(g.url || '') ? g.url : `https://www.roblox.com/communities/${gid}`;
        const meta = wmGroupMeta.get(gid);
        const iconUrl = (/^https:\/\//i.test(g.icon_url || '') ? g.icon_url : null) || (meta && meta.iconUrl) || null;
        const isBuiltin = BUILTIN_GROUP_IDS.has(gid);
        const leadText = g.owner ? `@${g.owner}` : (meta && meta.robloxOwner ? `@${meta.robloxOwner}` : 'group owner');
        return el('article', { class: 'wm-card' },
          el('div', { class: 'wm-card-top' },
            pill(isBuiltin ? 'src-builtin' : 'src-dashboard', isBuiltin ? 'Built-in' : 'Dashboard'),
            el('span', { class: 'hint' }, `Group #${gid}`)),
          el('div', { class: 'wm-group-head' },
            iconUrl
              ? el('img', { class: 'wm-group-icon', src: iconUrl, alt: `${g.name} logo`, loading: 'lazy' })
              : el('div', { class: 'wm-group-fallback' }, (g.name || '?').charAt(0).toUpperCase()),
            el('div', { class: 'wm-group-info' },
              el('h3', {}, g.name),
              el('span', { class: 'hint' }, `Lead: ${leadText}`))),
          el('div', { class: 'wm-meta' },
            meta && meta.members != null ? el('span', {}, el('b', {}, Number(meta.members).toLocaleString()), ' Members') : '',
            meta && meta.gamesCount != null ? el('span', {}, el('b', {}, meta.gamesCount), ` Public ${meta.gamesCount === 1 ? 'Game' : 'Games'}`) : '',
            !iconUrl ? el('span', { style: 'color:var(--danger)' }, 'Logo missing') : ''),
          g.description ? el('p', { class: 'wm-group-desc' }, g.description) : '',
          el('div', { class: 'row-btns' },
            el('a', { class: 'btn btn-ghost btn-sm', href, target: '_blank', rel: 'noopener noreferrer' }, 'Roblox'),
            el('button', {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: () => wmStartEditGroup(g)
            }, 'Edit'),
            el('button', {
              type: 'button',
              class: 'btn btn-danger btn-sm',
              onclick: async ev => {
                if (!confirm(`Remove "${g.name}" (Group #${gid}) from the website? Its games will also leave the site immediately. You can add it back any time.`)) return;
                await busy(ev.currentTarget, async () => {
                  const { error } = await sb.from('site_groups').delete().eq('id', g.id);
                  if (error) return toast(friendly(error), true);
                  if (sgrEditingGroup && String(sgrEditingGroup.group_id) === gid) sgrResetEdit();
                  toast(`Removed "${g.name}" from the website.`);
                  await loadSiteGroups();
                  wmCatalogKey = '';
                  await wmLoadCatalog(true);
                  paintSiteGroups();
                  paintSiteGames();
                });
              }
            }, 'Remove from site'))
        );
      }));

      if (empty) {
        empty.hidden = filtered.length > 0;
        empty.textContent = siteGroups.length
          ? 'No groups match that search.'
          : 'No groups on the website yet. Paste a Roblox group link above to add one.';
      }
    }

    function renderSiteGames() {
      if (!isFounder()) return;
      bindWebsiteManager();
      paintSiteGames();
    }

    let sitePartners = [];

    async function loadSitePartners() {
      const r = await sb.from('site_partners').select('*').order('created_at', { ascending: true });
      sitePartners = r.error ? [] : (r.data || []);
      paintSitePartners(r.error ? r.error.message : null);
    }

    function paintSitePartners(error) {
      const list = $('#sp-list'), empty = $('#sp-empty');
      if (!list) return;
      const cnt = $('#wm-tab-cnt-partners');
      if (cnt) cnt.textContent = sitePartners.length;
      if (error) {
        list.replaceChildren(el('p', { class: 'note err' }, `The site_partners table isn't set up in Supabase yet (${error}). Run supabase/setup.sql in Supabase → SQL Editor.`));
        if (empty) empty.hidden = true;
        return;
      }
      list.replaceChildren(...sitePartners.map(p => el('article', { class: 'wm-card' },
        el('div', { class: 'wm-group-head' },
          el('img', { class: 'wm-group-icon', src: p.logo, alt: `${p.name} logo`, style: 'object-fit:contain;background:#1b1b1f' }),
          el('div', { class: 'wm-group-info' }, el('h3', {}, p.name), el('span', { class: 'hint' }, p.url || 'No link'))),
        el('div', { class: 'row-btns' },
          el('button', {
            type: 'button',
            class: 'btn btn-danger btn-sm',
            onclick: async ev => {
              if (!confirm(`Remove "${p.name}" from the website?`)) return;
              await busy(ev.currentTarget, async () => {
                const { error: delError } = await sb.from('site_partners').delete().eq('id', p.id);
                if (delError) return toast(friendly(delError), true);
                toast(`Removed "${p.name}".`);
                await loadSitePartners();
              });
            }
          }, 'Remove from site')))));
      if (empty) empty.hidden = sitePartners.length > 0;
    }

    // Shrink the picked image to a small PNG so it can be stored with the partner.
    async function partnerLogoData(file) {
      const img = await createImageBitmap(file);
      const scale = Math.min(1, 320 / img.width, 160 / img.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    }

    function bindSitePartners() {
      const form = $('#sp-form'), note = $('#sp-note');
      if (!form) return;
      form.addEventListener('submit', e => {
        e.preventDefault();
        if (!isFounder()) return;
        const name = form.elements.namedItem('name').value.trim();
        const url = form.elements.namedItem('url').value.trim();
        const file = form.elements.namedItem('logo').files[0];
        if (!name || !file) return say(note, 'Add a studio name and pick a logo.', true);
        if (url && !url.startsWith('https://')) return say(note, 'The link must start with https://', true);
        busy($('#sp-submit-btn'), async () => {
          try {
            const logo = await partnerLogoData(file);
            if (logo.length > 300000) return say(note, 'That logo is too detailed. Try a simpler image.', true);
            const { error } = await sb.from('site_partners').insert({ name, logo, url: url || null });
            if (error) return say(note, friendly(error), true);
            form.reset();
            say(note, `Added "${name}". It shows on the website after the next rebuild (about 10 minutes).`);
            await loadSitePartners();
          } catch {
            say(note, 'Could not read that image. Try a PNG or JPG.', true);
          }
        });
      });
    }

    async function renderSiteGroups() {
      if (!isFounder()) return;
      bindWebsiteManager();
      await loadSitePartners();
      await loadSiteGroups();
      paintSiteGroups();
      paintSiteGames();
      await wmLoadCatalog(false);
      paintSiteGroups();
      paintSiteGames();
    }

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
      $('#hook-state').textContent = data.webhook_set ? 'Webhook connected' : 'No webhook yet';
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
    const paintLocal = () => { const n = localSubs().length; $('#import-local').hidden = !n; $('#import-local').textContent = `Import ${n} game${n === 1 ? '' : 's'} found in this browser`; };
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
      const [h, rb0] = await Promise.all([
        sb.from('game_stats').select('ccu,visits,recorded_at').eq('game_id', g.id).gte('recorded_at', since).order('recorded_at', { ascending: false }).limit(1000),
        g.universe_id ? sb.from('roblox_games').select(RBX_COLS).eq('universe_id', g.universe_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const rb = rb0.error && g.universe_id
        ? await sb.from('roblox_games').select(RBX_COLS_LEGACY).eq('universe_id', g.universe_id).maybeSingle()
        : rb0;
      if (openId !== id) return;
      const hist = (h.data || []).reverse();
      const live = rb.data;
      const mine = g.submitted_by === me.id && !g.legacy_by;
      const canEdit = isStaff() || (mine && g.status === 'pending');
      const canDelete = isOwner() || (mine && g.status === 'pending');
      $('#dlg-status').textContent = `${STATUS[g.status]}, ${g.genre}`;
      $('#dlg-title').textContent = g.name;
      $('#dlg-sub').replaceChildren(`Sent by ${byName(g)} · ${ago(g.created_at)}`, g.reviewed_by ? ` · reviewed by ${nameOf(g.reviewed_by)}` : '');
      const body = $('#dlg-body');
      const sections = [
        live && live.thumb_url && /^https:\/\//.test(live.thumb_url) ? el('img', { class: 'dlg-thumb', src: live.thumb_url, alt: g.name }) : '',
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
        el('div', { class: 'charts' }, chart(hist, 'ccu', 'CCU history', '#38BDF8'), chart(hist, 'visits', 'Visits history', '#3B82F6')),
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
          el('button', { class: 'btn btn-red', type: 'submit' }, 'Add snapshot'));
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
            el('button', { type: 'button', class: 'btn btn-ok', onclick: () => review('approved') }, 'Approve'),
            el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => review('rejected') }, 'Pass'),
            g.status !== 'pending' ? el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => review('pending') }, 'Back to waiting') : '')));
      }

      // edit / delete
      if (canEdit || canDelete) {
        const tools = el('div', { class: 'row-btns' });
        if (canEdit) tools.append(el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => showEdit(g) }, 'Edit details'));
        if (canDelete) tools.append(el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => confirm(`Delete "${g.name}"? This can't be undone.`) && run(sb.from('games').delete().eq('id', g.id), 'Deleted.').then(ok => ok && dlg.close()) }, 'Delete'));
        sections.push(el('section', { class: 'dlg-sec' }, tools));
      }
      body.replaceChildren(...sections);
      if (!dlg.open) dlg.showModal();
    }
    const reopen = () => { if (openId) openGame(openId); };
    const starBtnDlg = g => { const b = starBtn(g); b.addEventListener('click', () => setTimeout(reopen, 400)); return b; };

    function showEdit(g) {
      const fields = [['name', 'Game name', 'text'], ['Link', 'Roblox link or place ID', 'text'], ['genre', 'Genre', 'genre'], ['ccu', 'CCU', 'number'], ['visits', 'Visits', 'number'],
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
      f.append(el('div', { class: 'row-btns' }, el('button', { class: 'btn btn-red', type: 'submit' }, 'Save'), el('button', { class: 'btn btn-ghost', type: 'button', onclick: reopen }, 'Cancel')), note);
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
    /* ---------- Income tracking (Founder, Co-Founder & Management view · owners edit) ---------- */
    // Robux and USD are never mixed or converted. Estimated, confirmed and payout figures are kept apart.
    // A figure only appears if it was read from a source or typed in by an owner; missing days stay empty.
    let incGames = [], incEntries = [], incSettings = null, incErr = null, incBound = false, incLoading = null, incSearch = [], incShow = 50;
    const INC_KIND = { estimated: 'Estimated', confirmed: 'Confirmed', payout: 'Payout' };
    const INC_SOURCE = { creatorexchange: 'CreatorExchange', roblox_creator_hub: 'Roblox Creator Hub', roblox_devex: 'Roblox DevEx', payment_record: 'Payment record', other: 'Other' };
    const CX_STATUS = { waiting: ['pending', 'Waiting'], ok: ['approved', 'Reading'], no_data: ['rejected', 'No estimate'], not_found: ['rejected', 'Not on CX'], blocked: ['declined', 'Blocked · manual'], error: ['declined', 'Error'] };
    const money = (v, cur) => (v == null ? '—' : cur === 'USD'
      ? '$' + Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : 'R$ ' + Math.round(Number(v)).toLocaleString());
    const moneyShort = (v, cur) => (v == null ? '—' : cur === 'USD' ? (Math.abs(v) >= 1e4 ? '$' + fmt(v) : money(v, cur)) : 'R$ ' + fmt(v));
    const dnum = d => Math.floor(Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / 86400e3);
    const dstr = n => new Date(n * 86400e3).toISOString().slice(0, 10);
    const todayN = () => Math.floor(Date.now() / 86400e3);
    const incGame = id => incGames.find(g => g.id === id);
    // RUSHED's share of an entry: total revenue × (1 − revenue shares) × ownership, unless it is already RUSHED's share.
    const shareFactor = g => (g ? (1 - Number(g.revenue_share_pct || 0) / 100) * (Number(g.ownership_pct ?? 100) / 100) : 1);
    const entryShare = e => (e.share_applied || !e.game_id ? Number(e.amount) : Number(e.amount) * shareFactor(incGame(e.game_id)));
    const shareLabel = g => {
      const f = shareFactor(g);
      return `${(f * 100).toFixed(f * 100 % 1 ? 1 : 0)}%`;
    };
    // Sum RUSHED's share over a day window; entries covering longer periods are spread evenly over their days.
    // Returns { value, covered } where covered = number of days in the window that have any data.
    function windowSum(list, a, b) {
      let value = null; const days = new Set();
      for (const e of list) {
        const s = dnum(e.period_start), t = dnum(e.period_end), lo = Math.max(a, s), hi = Math.min(b, t);
        if (hi < lo) continue;
        value = (value || 0) + entryShare(e) * ((hi - lo + 1) / (t - s + 1));
        for (let d = lo; d <= hi; d++) days.add(d);
      }
      return { value, covered: days.size };
    }
    const pick = (kind, cur, gameId) => incEntries.filter(e => e.kind === kind && e.currency === cur && (gameId === undefined || e.game_id === gameId));
    const isIncomeEditor = () => isOwner();
    // Most recent single day (up to today) that has an estimate, optionally for one game.
    const latestDay = gameId => {
      const days = pick('estimated', 'ROBUX', gameId).filter(e => e.period_start === e.period_end).map(e => dnum(e.period_start)).filter(d => d <= todayN());
      return days.length ? Math.max(...days) : null;
    };

    async function loadIncome() {
      if (incLoading) return incLoading;
      incLoading = (async () => {
        const [g, e, s] = await Promise.all([
          sb.from('income_games').select('*').order('name'),
          fetchAll(() => sb.from('income_entries').select('*').order('period_start', { ascending: false }).order('id', { ascending: false })),
          sb.from('income_settings').select('*').maybeSingle(),
        ]);
        incErr = g.error || e.error ? (g.error || e.error).message : null;
        incGames = g.error ? [] : g.data;
        incEntries = e.error ? [] : e.data;
        incSettings = s.error ? null : s.data;
      })();
      try { await incLoading; } finally { incLoading = null; }
    }
    const incReload = async okText => { if (okText) toast(okText); await loadIncome(); paintIncome(); };
    const incRun = async (promise, okText) => {
      const { error } = await promise;
      if (error) { toast(friendly(error), true); return false; }
      await incReload(okText);
      return true;
    };

    async function renderIncome() {
      if (!isIncomeViewer()) return;
      bindIncome();
      await loadIncome();
      paintIncome();
    }

    function paintIncome() {
      const setup = $('#inc-setup');
      if (incErr) {
        setup.hidden = false;
        setup.textContent = `Income tracking isn't set up in Supabase yet (${incErr}). Run the whole supabase/setup.sql file again in Supabase → SQL Editor. It's safe to run more than once.`;
      } else setup.hidden = true;

      const y = todayN();
      const stat = (id, val, sub) => { $('#' + id).textContent = val; $('#' + id + '-sub').textContent = sub; };
      const both = (kind, label) => {
        const r = pick(kind, 'ROBUX'), u = pick(kind, 'USD');
        const rs = r.length ? r.reduce((t, e) => t + entryShare(e), 0) : null, us = u.length ? u.reduce((t, e) => t + entryShare(e), 0) : null;
        const main = rs != null ? money(rs, 'ROBUX') : us != null ? money(us, 'USD') : '—';
        const sub = rs != null && us != null ? `+ ${money(us, 'USD')} (kept separate)` : rs == null && us == null ? `No ${label} figures yet` : `${(rs != null ? r : u).length} entr${(rs != null ? r : u).length === 1 ? 'y' : 'ies'}`;
        return [main, sub];
      };
      stat('inc-t-est', ...both('estimated', 'estimated'));
      stat('inc-t-conf', ...both('confirmed', 'confirmed'));
      stat('inc-t-pay', ...both('payout', 'payout'));

      const stamps = [...incEntries.map(e => e.updated_at), ...incGames.map(g => g.cx_ok_at)].filter(Boolean).sort();
      const last = stamps[stamps.length - 1];
      $('#inc-t-upd').textContent = last ? ago(last) : '—';
      $('#inc-t-upd-sub').textContent = last ? new Date(last).toLocaleString() : 'Nothing recorded yet';

      const win = (id, a, b, n) => {
        const est = windowSum(pick('estimated', 'ROBUX'), a, b), conf = windowSum(pick('confirmed', 'ROBUX'), a, b);
        $('#' + id).textContent = est.value != null ? money(est.value, 'ROBUX') : '—';
        const parts = [est.value != null ? `estimated · ${est.covered}/${n} day${n > 1 ? 's' : ''} with data` : 'no estimates for this period'];
        if (conf.value != null) parts.push(`confirmed ${money(conf.value, 'ROBUX')} (${conf.covered}/${n})`);
        $('#' + id + '-sub').textContent = parts.join(' · ');
      };
      const ld = latestDay();
      if (ld != null) { win('inc-d', ld, ld, 1); $('#inc-d-sub').textContent = `${new Date(dstr(ld) + 'T12:00:00Z').toLocaleDateString()} · ` + $('#inc-d-sub').textContent.replace(/ · 1\/1 day with data/, ''); }
      else { $('#inc-d').textContent = '—'; $('#inc-d-sub').textContent = 'no estimates yet'; }
      win('inc-w', y - 6, y, 7); win('inc-m', y - 29, y, 30);

      $('#inc-games-n').textContent = incGames.length;
      const st = incSettings;
      $('#inc-cx-state').replaceChildren(
        !st ? '' : !st.cx_enabled ? 'CreatorExchange auto-read is off'
          : st.blocked_until && new Date(st.blocked_until) > new Date() ? `CreatorExchange paused until ${new Date(st.blocked_until).toLocaleString()}`
          : `CreatorExchange auto-read on${st.last_ok ? ` · last answer ${ago(st.last_ok)}` : ''}`,
        st && isIncomeEditor() ? el('button', { type: 'button', class: 'Link', style: 'margin-left:6px;background:none;border:0;padding:0;cursor:pointer;color:var(--purple);font:inherit',
          onclick: () => incRun(sb.from('income_settings').update({ cx_enabled: !st.cx_enabled }).eq('id', true), st.cx_enabled ? 'Automatic reading turned off.' : 'Automatic reading turned on.') }, st.cx_enabled ? 'turn off' : 'turn on') : '');

      paintIncomeCharts(y);
      paintIncomeRows(y);
      paintIncomeEntries();
      paintIncomeSelects();
      paintIncomeQuick();
    }

    // Multi-line chart in the same style as the game history charts. Null values are gaps.
    function incChart(title, labels, series, cur, emptyText) {
      const box = el('div', { class: 'chart' }, el('b', {}, title));
      const all = series.flatMap(s => s.values).filter(v => v != null);
      if (!all.length) { box.append(el('p', { class: 'empty' }, emptyText)); return box; }
      const W = 300, H = 110, P = 4, n = labels.length, hi = Math.max(...all, 0) || 1;
      const x = i => P + (n > 1 ? i / (n - 1) : 0.5) * (W - P * 2), yv = v => P + (1 - v / hi) * (H - P * 2);
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', `0 0 ${W} ${H + 18}`); svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `${title}: ${series.map(s => `${s.name} ${s.values.filter(v => v != null).length} points`).join(', ')}`);
      const add = (tag, attrs, text) => { const nd = document.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => nd.setAttribute(k, v)); if (text != null) nd.textContent = text; svg.append(nd); return nd; };
      [P, H / 2, H - P].forEach(yy => add('line', { x1: 0, x2: W, y1: yy, y2: yy, class: 'grid' }));
      for (const s of series) {
        let run = [];
        const flush = () => { if (run.length > 1) add('polyline', { points: run.map(p => p.join(',')).join(' '), fill: 'none', stroke: s.color, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }); run = []; };
        s.values.forEach((v, i) => {
          if (v == null) { flush(); return; }
          const p = [x(i).toFixed(1), yv(v).toFixed(1)]; run.push(p);
          add('circle', { cx: p[0], cy: p[1], r: 2.4, fill: s.color }).append(Object.assign(document.createElementNS(ns, 'title'), { textContent: `${s.name}: ${money(v, cur)} · ${labels[i]}` }));
        });
        flush();
      }
      add('text', { x: 0, y: H + 14, class: 'axis' }, labels[0]);
      add('text', { x: W, y: H + 14, class: 'axis', 'text-anchor': 'end' }, labels[n - 1]);
      add('text', { x: 0, y: 10, class: 'axis' }, 'max ' + moneyShort(hi, cur));
      box.append(svg, el('div', { class: 'inc-legend' }, series.map(s => el('span', {}, el('i', { style: `background:${s.color}` }), s.name))));
      return box;
    }
    function paintIncomeCharts(y) {
      const days = Array.from({ length: 90 }, (_, i) => y - 89 + i);
      const daily = list => days.map(d => windowSum(list, d, d).value);
      const robux = incChart('Robux per day', days.map(d => day(dstr(d) + 'T12:00:00Z')),
        [{ name: 'Estimated', color: '#38BDF8', values: daily(pick('estimated', 'ROBUX')) }, { name: 'Confirmed', color: '#34D399', values: daily(pick('confirmed', 'ROBUX')) }],
        'ROBUX', 'No Robux figures in the last 90 days yet.');
      // USD by month (last 12 months)
      const now = new Date(), months = [];
      for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push([dnum(d.toISOString()), dnum(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString()), d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' })]); }
      const monthly = list => months.map(([a, b]) => windowSum(list, a, b).value);
      const usd = incChart('USD per month', months.map(m => m[2]),
        [{ name: 'Payouts received', color: '#3B82F6', values: monthly(pick('payout', 'USD')) }, { name: 'Confirmed', color: '#34D399', values: monthly(pick('confirmed', 'USD')) }],
        'USD', 'No USD figures in the last 12 months yet.');
      $('#inc-charts').replaceChildren(robux, usd);
    }

    function paintIncomeRows(y) {
      const rows = incGames.map(g => {
        const est = pick('estimated', 'ROBUX', g.id), conf = pick('confirmed', 'ROBUX', g.id), ld = latestDay(g.id);
        const yd = ld != null ? windowSum(est, ld, ld) : { value: null }, m = windowSum(est, y - 29, y), cm = windowSum(conf, y - 29, y);
        const payR = pick('payout', 'ROBUX', g.id), payU = pick('payout', 'USD', g.id), confU = windowSum(pick('confirmed', 'USD', g.id), y - 29, y);
        const sum = l => (l.length ? l.reduce((t, e) => t + entryShare(e), 0) : null);
        const [cls, txt] = CX_STATUS[g.cx_status] || ['', g.cx_status];
        return { g, yd: yd.value, html: el('div', { class: 'tr', role: 'row' },
          el('span', { class: 'g-name', role: 'cell' }, el('button', { type: 'button', onclick: () => openIncomeGame(g.id) }, g.name), el('small', {}, `Universe #${g.universe_id}`)),
          el('span', { role: 'cell' }, shareLabel(g), el('small', {}, `${Number(g.ownership_pct)}% owned${Number(g.revenue_share_pct) ? ` · ${Number(g.revenue_share_pct)}% shared` : ''}`)),
          el('span', { role: 'cell' }, yd.value != null ? money(yd.value, 'ROBUX') : '—', el('small', {}, yd.value != null ? `est. · ${new Date(dstr(ld) + 'T12:00:00Z').toLocaleDateString()}` : 'no data')),
          el('span', { role: 'cell', class: 'inc-hide-md' }, m.value != null ? money(m.value, 'ROBUX') : '—', el('small', {}, m.value != null ? `${m.covered}/30 days` : 'no data')),
          el('span', { role: 'cell' }, cm.value != null ? money(cm.value, 'ROBUX') : confU.value != null ? money(confU.value, 'USD') : '—',
            el('small', {}, cm.value != null && confU.value != null ? `+ ${money(confU.value, 'USD')}` : cm.value != null || confU.value != null ? 'Creator Hub' : 'none entered')),
          el('span', { role: 'cell', class: 'inc-hide-md' }, sum(payU) != null ? money(sum(payU), 'USD') : sum(payR) != null ? money(sum(payR), 'ROBUX') : '—',
            el('small', {}, sum(payU) != null && sum(payR) != null ? `+ ${money(sum(payR), 'ROBUX')}` : sum(payU) != null || sum(payR) != null ? 'received' : 'none yet')),
          el('span', { role: 'cell', class: 'inc-hide-md' }, g.cx_auto ? pill(cls, txt) : pill('', 'Manual only'),
            el('small', {}, g.cx_checked_at ? `checked ${ago(g.cx_checked_at)}` : 'not checked yet')),
          el('span', { role: 'cell' }, el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => openIncomeGame(g.id) }, 'Details'))) };
      }).sort((a, b) => (b.yd ?? -1) - (a.yd ?? -1) || a.g.name.localeCompare(b.g.name));
      $('#inc-rows').replaceChildren(...rows.map(r => r.html));
      $('#inc-rows-empty').hidden = incGames.length > 0;
      $('#inc-rows-empty').textContent = isIncomeEditor() ? 'No games tracked yet. Search for one below to start.' : 'No games tracked yet. An owner can add them.';
    }

    const sourceCell = e => {
      const href = /^https:\/\//i.test(e.source_url || '') ? e.source_url : null;
      const label = INC_SOURCE[e.source] || e.source;
      return el('span', { role: 'cell', class: 'inc-hide-md' },
        href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label) : label,
        el('small', {}, [e.source_detail, e.entered_by ? `by ${nameOf(e.entered_by)}` : 'read automatically', e.corrected ? `corrected${e.updated_by ? ` by ${nameOf(e.updated_by)}` : ''}${e.original_amount != null ? ` (was ${money(e.original_amount, e.currency)})` : ''}` : ''].filter(Boolean).join(' · ')),
        e.evidence ? el('small', { title: e.evidence }, `Read: “${e.evidence.slice(0, 80)}${e.evidence.length > 80 ? '…' : ''}”`) : '');
    };
    const periodText = e => (e.period_start === e.period_end ? new Date(e.period_start + 'T12:00:00Z').toLocaleDateString() : `${new Date(e.period_start + 'T12:00:00Z').toLocaleDateString()} – ${new Date(e.period_end + 'T12:00:00Z').toLocaleDateString()}`);
    function entryRow(e) {
      const g = incGame(e.game_id);
      return el('div', { class: 'tr', role: 'row' },
        el('span', { role: 'cell' }, periodText(e)),
        el('span', { role: 'cell' }, g ? g.name : 'Whole studio'),
        el('span', { role: 'cell' }, pill(e.kind === 'payout' ? 'approved' : e.kind === 'confirmed' ? 'talking' : '', INC_KIND[e.kind]), el('small', {}, e.currency === 'USD' ? 'USD' : 'Robux')),
        el('span', { role: 'cell' }, money(e.amount, e.currency), el('small', {}, e.share_applied || !e.game_id ? 'RUSHED share' : 'game total')),
        el('span', { role: 'cell', class: 'inc-hide-md' }, money(entryShare(e), e.currency), el('small', {}, e.share_applied || !e.game_id ? 'as entered' : `× ${shareLabel(g)}`)),
        sourceCell(e),
        el('span', { role: 'cell' }, isIncomeEditor() ? el('span', { class: 'row-btns' },
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => editIncomeEntry(e) }, 'FIX'),
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => confirm('Delete this income entry? This can\'t be undone.') && incRun(sb.from('income_entries').delete().eq('id', e.id), 'Entry deleted.') }, '✕')) : ''));
    }
    function paintIncomeEntries() {
      const fg = $('#inc-f-game').value, fk = $('#inc-f-kind').value, fc = $('#inc-f-cur').value;
      const list = incEntries.filter(e => (!fg || (fg === 'studio' ? !e.game_id : String(e.game_id) === fg)) && (!fk || e.kind === fk) && (!fc || e.currency === fc));
      $('#inc-entries').replaceChildren(...list.slice(0, incShow).map(entryRow),
        list.length > incShow ? el('div', { class: 'tr', role: 'row' }, el('span', { role: 'cell' }, el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { incShow += 50; paintIncomeEntries(); } }, `SHOW MORE (${list.length - incShow} left)`))) : '');
      $('#inc-e-count').textContent = `${list.length} entr${list.length === 1 ? 'y' : 'ies'}${list.length > incShow ? ` · newest ${incShow} shown` : ''}`;
      $('#inc-entries-empty').hidden = list.length > 0;
    }
    function paintIncomeSelects() {
      const opts = (sel, first) => {
        const keep = sel.value;
        sel.replaceChildren(...first, ...incGames.map(g => el('option', { value: g.id }, g.name)));
        if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
      };
      opts($('#inc-f-game'), [el('option', { value: '' }, 'All games'), el('option', { value: 'studio' }, 'Whole studio')]);
      opts($('#inc-e-game'), [el('option', { value: '' }, 'Whole studio (e.g. a DevEx cash-out)')]);
    }
    // One-click add for games already published on the RUSHED website.
    function paintIncomeQuick() {
      const box = $('#inc-quick');
      if (!isIncomeEditor()) return;
      const have = new Set(incGames.map(g => String(g.universe_id)));
      const todo = siteGames.filter(g => !have.has(String(g.universe_id)));
      box.replaceChildren(...(todo.length ? [el('p', { class: 'hint' }, 'From the RUSHED website'), el('div', { class: 'row-btns' }, todo.map(g =>
        el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: e => busy(e.currentTarget, () => trackIncomeGame({ universe_id: Number(g.universe_id), place_id: Number(g.place_id), name: g.name, thumb_url: g.thumb_url })) }, `+ ${g.name}`)))] : []));
    }

    /* Roblox lookups (public data through roproxy, same as Website Games) */
    const rpx = url => fetch(url, { headers: { Accept: 'application/json' } }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    async function robloxDetails(uids) {
      if (!uids.length) return [];
      const ids = uids.join(',');
      const [det, ic] = await Promise.all([
        rpx(`https://games.roproxy.com/v1/games?universeIds=${ids}`),
        rpx(`https://thumbnails.roproxy.com/v1/games/icons?universeIds=${ids}&size=150x150&format=Png&isCircular=false`),
      ]);
      const icons = new Map(((ic && ic.data) || []).map(i => [String(i.targetId), i.imageUrl]));
      return ((det && det.data) || []).map(d => ({
        universe_id: Number(d.id), place_id: Number(d.rootPlaceId), name: d.name || 'Untitled', creator_name: d.creator ? d.creator.name : null,
        playing: d.playing, visits: d.visits, thumb_url: icons.get(String(d.id)) || null,
      }));
    }
    async function searchRoblox(q) {
      const id = placeId(q) || (String(q).match(/^\s*(\d{5,})\s*$/) || [])[1];
      if (id) {
        const u = await rpx(`https://apis.roproxy.com/universes/v1/places/${id}/universe`);
        const tries = [u && u.universeId ? String(u.universeId) : null, id].filter(Boolean);
        for (const uid of [...new Set(tries)]) { const r = await robloxDetails([uid]); if (r.length) return r; }
        return [];
      }
      const res = await rpx(`https://apis.roproxy.com/search-api/omni-search?searchQuery=${encodeURIComponent(q)}&sessionId=${crypto.randomUUID ? crypto.randomUUID() : Date.now()}&pageType=all`);
      if (!res) throw new Error('Roblox search didn\'t answer. Paste the game link or ID instead.');
      const uids = [...new Set((res.searchResults || []).flatMap(s => s.contents || []).filter(c => c.contentType === 'Game' && c.universeId && !c.isSponsored).map(c => String(c.universeId)))].slice(0, 8);
      const list = await robloxDetails(uids);
      return uids.map(u => list.find(x => String(x.universe_id) === u)).filter(Boolean);
    }
    async function trackIncomeGame(r) {
      if (!isIncomeEditor()) return;
      if (incGames.some(g => String(g.universe_id) === String(r.universe_id))) return toast(`"${r.name}" is already tracked.`);
      const { data, error } = await sb.from('income_games').insert({
        universe_id: r.universe_id, place_id: r.place_id || null, name: r.name, creator_name: r.creator_name || null,
        thumb_url: /^https:\/\//.test(r.thumb_url || '') ? r.thumb_url : null, cx_url: cxUrl(r.universe_id, r.name),
      }).select().single();
      if (error) return toast(friendly(error), true);
      const { data: msg } = await sb.rpc('income_cx_fetch', { gid: data.id });
      await incReload(`Now tracking "${r.name}". ${msg || ''}`);
      incSearch = incSearch.filter(x => x.universe_id !== r.universe_id); paintIncomeResults();
      setTimeout(() => { if (isIncomeViewer()) sb.rpc('income_tick').then(() => incReload()); }, 8000);
    }
    function paintIncomeResults() {
      $('#inc-results').replaceChildren(...incSearch.map(r => {
        const tracked = incGames.some(g => String(g.universe_id) === String(r.universe_id));
        return el('div', { class: 'inc-result' },
          r.thumb_url ? el('img', { src: r.thumb_url, alt: '', loading: 'lazy' }) : '',
          el('div', {}, el('b', {}, r.name), el('small', {}, `${r.creator_name ? `by ${r.creator_name} · ` : ''}Universe #${r.universe_id} · ${fmt(r.visits)} visits · ${fmt(r.playing)} playing`)),
          tracked ? pill('approved', 'Tracked') : el('button', { type: 'button', class: 'btn btn-red btn-sm', onclick: e => busy(e.currentTarget, () => trackIncomeGame(r)) }, 'Track'));
      }));
    }

    function bindIncome() {
      if (incBound) return;
      incBound = true;
      ['#inc-f-game', '#inc-f-kind', '#inc-f-cur'].forEach(s => $(s).addEventListener('change', () => { incShow = 50; paintIncomeEntries(); }));
      $('#inc-search-form').addEventListener('submit', e => {
        e.preventDefault();
        const q = $('#inc-q').value.trim(), note = $('#inc-search-note');
        if (!q) return say(note, 'Type a game name, paste its Roblox link, or enter its ID.', true);
        busy($('button[type=submit]', e.currentTarget), async () => {
          say(note, 'Searching Roblox…');
          try {
            incSearch = await searchRoblox(q);
            say(note, incSearch.length ? `Found ${incSearch.length} game${incSearch.length > 1 ? 's' : ''}. Check it's the right one, then press Track.` : 'No Roblox game found. Try the game link or its ID.', !incSearch.length);
          } catch (err) { incSearch = []; say(note, err.message, true); }
          paintIncomeResults();
        });
      });
      const ef = $('#inc-entry-form');
      const today = dstr(todayN());
      ef.period_start.value = today; ef.period_end.value = today;
      ef.game_id.addEventListener('change', () => { if (!ef.game_id.value) ef.share_applied.value = 'true'; });
      ef.addEventListener('submit', e => {
        e.preventDefault();
        const note = $('#inc-entry-note');
        const row = readIncomeEntry(ef, note); if (!row) return;
        busy($('button[type=submit]', ef), async () => {
          if (await incRun(sb.from('income_entries').insert(row), 'Income saved.')) { ef.amount.value = ''; ef.note.value = ''; say(note, 'Saved.'); }
        });
      });
      $('#inc-export').addEventListener('click', () => {
        const cols = ['period_start', 'period_end', 'game', 'universe_id', 'kind', 'currency', 'amount', 'amount_is', 'rushed_share', 'source', 'source_detail', 'source_url', 'entered_by', 'corrected', 'original_amount', 'note', 'updated_at'];
        const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = incEntries.map(e => { const g = incGame(e.game_id); return [e.period_start, e.period_end, g ? g.name : 'Whole studio', g ? g.universe_id : '', e.kind, e.currency, e.amount, e.share_applied || !e.game_id ? 'rushed_share' : 'game_total', entryShare(e).toFixed(2), INC_SOURCE[e.source] || e.source, e.source_detail, e.source_url, e.entered_by ? nameOf(e.entered_by) : 'automatic', e.corrected, e.original_amount, e.note, e.updated_at].map(q).join(','); });
        const blob = new Blob([[cols.join(','), ...lines].join('\n')], { type: 'text/csv' });
        const a = el('a', { href: URL.createObjectURL(blob), download: `rushed-income-${dstr(todayN())}.csv` }); document.body.append(a); a.click(); a.remove();
      });
      $('#inc-check-all').addEventListener('click', e => busy(e.currentTarget, async () => {
        const msgs = [];
        for (const g of incGames.filter(x => x.cx_auto)) { const { data, error } = await sb.rpc('income_cx_fetch', { gid: g.id }); msgs.push(error ? friendly(error) : data); }
        toast(msgs.length ? msgs[msgs.length - 1] : 'No games use automatic reading.');
        setTimeout(() => sb.rpc('income_tick').then(() => incReload()), 8000);
      }));
    }

    // Shared validation for the add form and the correction form.
    function readIncomeEntry(f, note) {
      const amount = Number(f.amount.value);
      if (f.amount.value === '' || !(amount >= 0)) return say(note, 'Enter the amount (0 or more).', true), null;
      if (!f.period_start.value || !f.period_end.value) return say(note, 'Pick the dates this money covers.', true), null;
      if (f.period_end.value < f.period_start.value) return say(note, 'The "To" date can\'t be before the "From" date.', true), null;
      const source = f.source.value, detail = f.source_detail.value.trim();
      if (source === 'other' && !detail) return say(note, 'Describe where this figure came from.', true), null;
      const url = f.source_url.value.trim();
      if (url && !/^https:\/\/\S+$/i.test(url)) return say(note, 'The source link must start with https://', true), null;
      const gameId = f.game_id ? f.game_id.value : undefined;
      const row = {
        kind: f.kind.value, currency: f.currency.value, amount: Math.round(amount * 100) / 100,
        period_start: f.period_start.value, period_end: f.period_end.value,
        share_applied: f.share_applied.value === 'true' || gameId === '',
        source, source_detail: detail || null, source_url: url || null, note: f.note.value.trim() || null,
      };
      if (gameId !== undefined) row.game_id = gameId ? Number(gameId) : null;
      return row;
    }

    function editIncomeEntry(e) {
      const g = incGame(e.game_id);
      const opt = (v, t, cur) => el('option', { value: v, selected: v === cur }, t);
      const f = el('form', { class: 'form', novalidate: true },
        el('p', { class: 'muted' }, `${g ? g.name : 'Whole studio'} · ${INC_KIND[e.kind]}. Changing the amount marks it as a manual correction and keeps the original value. Automatic updates never overwrite a correction.`),
        el('div', { class: 'form-grid' },
          el('label', {}, 'Type', el('select', { name: 'kind' }, opt('estimated', 'Estimate', e.kind), opt('confirmed', 'Confirmed earnings', e.kind), opt('payout', 'Payout received', e.kind))),
          el('label', {}, 'Currency', el('select', { name: 'currency' }, opt('ROBUX', 'Robux (R$)', e.currency), opt('USD', 'US dollars (USD)', e.currency))),
          el('label', {}, 'Amount', el('input', { name: 'amount', type: 'number', min: 0, step: '0.01', value: e.amount })),
          el('label', {}, 'This amount is', el('select', { name: 'share_applied' }, opt('false', 'The game\'s total revenue', String(e.share_applied)), opt('true', 'Already RUSHED\'s share', String(e.share_applied)))),
          el('label', {}, 'From', el('input', { name: 'period_start', type: 'date', value: e.period_start })),
          el('label', {}, 'To', el('input', { name: 'period_end', type: 'date', value: e.period_end })),
          el('label', {}, 'Source', el('select', { name: 'source' }, Object.entries(INC_SOURCE).map(([k, v]) => opt(k, v, e.source)))),
          el('label', {}, 'Source details', el('input', { name: 'source_detail', maxlength: 200, value: e.source_detail || '' })),
          el('label', { class: 'span-2' }, 'Source link', el('input', { name: 'source_url', type: 'url', value: e.source_url || '' })),
          el('label', { class: 'span-2' }, 'Note', el('input', { name: 'note', maxlength: 500, value: e.note || '' }))));
      const note = el('p', { class: 'note', role: 'status' });
      f.append(el('div', { class: 'row-btns' }, el('button', { class: 'btn btn-red', type: 'submit' }, 'Save correction'), el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Cancel')), note);
      f.addEventListener('submit', ev => {
        ev.preventDefault();
        const row = readIncomeEntry(f, note); if (!row) return;
        if (!e.game_id) row.share_applied = true;
        busy($('button[type=submit]', f), async () => { if (await incRun(sb.from('income_entries').update(row).eq('id', e.id), 'Correction saved.')) dlg.close(); });
      });
      openId = null;
      $('#dlg-status').textContent = 'Income correction';
      $('#dlg-title').textContent = `${money(e.amount, e.currency)} · ${periodText(e)}`;
      $('#dlg-sub').textContent = `Source: ${INC_SOURCE[e.source] || e.source}${e.entered_by ? ` · added by ${nameOf(e.entered_by)}` : ' · read automatically'}`;
      $('#dlg-body').replaceChildren(f);
      if (!dlg.open) dlg.showModal();
    }

    function openIncomeGame(id) {
      const g = incGame(id); if (!g) return;
      const y = todayN(), ld = latestDay(g.id);
      const [cls, txt] = CX_STATUS[g.cx_status] || ['', g.cx_status];
      const sum = (kind, cur) => { const l = pick(kind, cur, g.id); return l.length ? l.reduce((t, e) => t + entryShare(e), 0) : null; };
      const sections = [
        el('div', { class: 'metrics' },
          metric('RUSHED share', shareLabel(g), `${Number(g.ownership_pct)}% owned · ${Number(g.revenue_share_pct)}% paid out first`),
          metric('Est. latest day', ld != null ? money(windowSum(pick('estimated', 'ROBUX', g.id), ld, ld).value, 'ROBUX') : '—', ld != null ? `CreatorExchange · ${new Date(dstr(ld) + 'T12:00:00Z').toLocaleDateString()}` : 'CreatorExchange'),
          metric('Confirmed (all)', sum('confirmed', 'ROBUX') != null ? money(sum('confirmed', 'ROBUX'), 'ROBUX') : '—', sum('confirmed', 'USD') != null ? `+ ${money(sum('confirmed', 'USD'), 'USD')}` : ''),
          metric('Payouts (all)', sum('payout', 'USD') != null ? money(sum('payout', 'USD'), 'USD') : '—', sum('payout', 'ROBUX') != null ? `+ ${money(sum('payout', 'ROBUX'), 'ROBUX')}` : '')),
        el('div', { class: 'row-btns' },
          g.place_id ? el('a', { class: 'btn btn-ghost btn-sm', href: `https://www.roblox.com/games/${g.place_id}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open on Roblox') : '',
          /^https:\/\//.test(g.cx_url || '') ? el('a', { class: 'btn btn-ghost btn-sm', href: g.cx_url, target: '_blank', rel: 'noopener noreferrer' }, 'Open on Creator Exchange') : ''),
        el('p', { class: 'muted small' }, 'CreatorExchange: ', g.cx_auto ? pill(cls, txt) : pill('', 'Manual only'),
          ` ${g.cx_checked_at ? `last checked ${ago(g.cx_checked_at)}` : 'not checked yet'}${g.cx_ok_at ? ` · last read ${ago(g.cx_ok_at)}` : ''}${g.cx_name ? ` · page: “${g.cx_name}”` : ''}`),
        g.cx_note ? el('p', { class: 'notes' }, g.cx_note) : '',
      ];
      if (isIncomeEditor()) {
        const f = el('form', { class: 'form', novalidate: true },
          el('div', { class: 'form-grid' },
            el('label', {}, 'RUSHED ownership (%)', el('input', { name: 'own', type: 'number', min: 0, max: 100, step: '0.01', value: g.ownership_pct })),
            el('label', {}, 'Revenue paid to others first (%)', el('input', { name: 'rs', type: 'number', min: 0, max: 100, step: '0.01', value: g.revenue_share_pct })),
            el('label', { class: 'span-2' }, 'Share notes', el('input', { name: 'sn', maxlength: 300, value: g.share_note || '', placeholder: 'e.g. 20% to the original dev, RUSHED owns 60% of the rest' })),
            el('label', { class: 'span-2' }, 'CreatorExchange page', el('input', { name: 'cx', type: 'url', value: g.cx_url || '' }))),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'auto', checked: g.cx_auto }), ' Read the estimate from CreatorExchange automatically (twice a day)'),
          el('p', { class: 'hint' }, 'RUSHED share = game total × (100% − revenue paid to others) × ownership. It applies to all of this game\'s figures that were entered as the game\'s total.'));
        const note = el('p', { class: 'note', role: 'status' });
        f.append(el('div', { class: 'row-btns' },
          el('button', { class: 'btn btn-red', type: 'submit' }, 'Save'),
          el('button', { class: 'btn btn-ghost', type: 'button', onclick: ev => busy(ev.currentTarget, async () => {
            const { data, error } = await sb.rpc('income_cx_fetch', { gid: g.id });
            say(note, error ? friendly(error) : data, !!error);
            setTimeout(() => sb.rpc('income_tick').then(async () => { await incReload(); if (dlg.open) openIncomeGame(g.id); }), 8000);
          }) }, 'Check CreatorExchange now'),
          el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => confirm(`Stop tracking "${g.name}"? All of its income entries are deleted too. Export a CSV first if you need them.`) && incRun(sb.from('income_games').delete().eq('id', g.id), 'Stopped tracking.').then(ok => ok && dlg.close()) }, 'Stop tracking')), note);
        f.addEventListener('submit', ev => {
          ev.preventDefault();
          const own = Number(f.own.value), rs = Number(f.rs.value), cx = f.cx.value.trim();
          if (f.own.value === '' || own < 0 || own > 100 || f.rs.value === '' || rs < 0 || rs > 100) return say(note, 'Percentages must be between 0 and 100.', true);
          if (cx && !/^https:\/\/creatorexchange\.io\//i.test(cx)) return say(note, 'The CreatorExchange page must start with https://creatorexchange.io/', true);
          busy($('button[type=submit]', f), async () => {
            if (await incRun(sb.from('income_games').update({ ownership_pct: own, revenue_share_pct: rs, share_note: f.sn.value.trim() || null, cx_url: cx || null, cx_auto: f.auto.checked }).eq('id', g.id), 'Saved.')) openIncomeGame(g.id);
          });
        });
        sections.push(el('section', { class: 'dlg-sec' }, el('h3', {}, 'Ownership, revenue shares & automatic reading'), f));
      } else if (g.share_note) sections.push(el('p', { class: 'notes' }, g.share_note));
      const mine = incEntries.filter(e => e.game_id === g.id);
      sections.push(el('section', { class: 'dlg-sec' }, el('h3', {}, `Income entries (${mine.length})`),
        mine.length ? el('div', { class: 'table income-entries', role: 'table' }, mine.slice(0, 60).map(entryRow)) : el('p', { class: 'empty' }, 'No income recorded for this game yet.')));
      openId = null;
      $('#dlg-status').textContent = `Income, universe #${g.universe_id}`;
      $('#dlg-title').textContent = g.name;
      $('#dlg-sub').textContent = `${g.creator_name ? `by ${g.creator_name} · ` : ''}tracked since ${new Date(g.created_at).toLocaleDateString()}`;
      $('#dlg-body').replaceChildren(...sections);
      if (!dlg.open) dlg.showModal();
    }

  }
})();
