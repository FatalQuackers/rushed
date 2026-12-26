// RUSHED bot control site: talks to host.js on the bot's host through Supabase.
// Only Founders can read or press anything. The database enforces that (supabase/setup.sql).
(() => {
  'use strict';
  const CFG = window.RUSHED_DASH || {};
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (v) { if (k === 'class') n.className = v; else n.setAttribute(k, v); }
    n.append(...kids);
    return n;
  };
  const say = (node, text, err = false) => { node.textContent = text || ''; node.classList.toggle('err', !!err); };
  const bhShow = (node, text, err) => { say(node, text, err); node.hidden = !text; };
  const busy = async (btn, fn) => { btn.disabled = true; try { return await fn(); } finally { btn.disabled = false; } };
  const ago = iso => {
    const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
    return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : new Date(iso).toLocaleDateString();
  };
  const friendly = e => {
    const m = (e && e.message) || 'Something went wrong.';
    if (/Invalid login credentials/i.test(m)) return 'That email and password don\'t match.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Couldn\'t reach the server. Check your connection.';
    if (/row-level security|permission denied/i.test(m)) return 'Only Founders can do that.';
    return m;
  };
  let toastTimer;
  const toast = (text, err = false) => { bhShow($('#toast'), text, err); clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, err ? 6000 : 3000); };

  if (!window.supabase || !CFG.supabaseUrl) { $('#gate').hidden = false; $('#gate-in').hidden = true; return bhShow($('#gate-err'), 'This page couldn\'t load. Refresh to try again.', true); }
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);

  let bhTimer = null, bhHost = null, bhWaiting = null, bhStick = true, bhDrawn = '';
  const BH_NAMES = { start: 'Start', stop: 'Stop', restart: 'Restart', update: 'Update' };
  const BH_BAD = /\berror\b|fail|crash|invalid|missing|couldn't|could not|stopped by itself|not found|refused|timed? ?out/i;
  const bhVisible = () => !$('#app').hidden && document.visibilityState === 'visible';
  const bhFor = iso => {
    const m = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60e3)), h = Math.floor(m / 60), d = Math.floor(h / 24);
    return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : m ? `${m}m` : 'under a minute';
  };

  async function pollBot() {
    clearTimeout(bhTimer);
    if (!bhVisible()) return;
    const [h, c] = await Promise.all([
      sb.from('bot_host').select('*').eq('id', 'rushed').maybeSingle(),
      sb.from('bot_commands').select('id,action,status,result,created_at').order('id', { ascending: false }).limit(10),
    ]);
    const err = h.error || c.error;
    paintBot(err ? bhHost : h.data, c.data || [], err);
    clearTimeout(bhTimer);
    if (bhVisible()) bhTimer = setTimeout(pollBot, 4000);
  }
  function paintLog() {
    const box = $('#log'), q = $('#q').value.trim().toLowerCase(), badOnly = $('#bad').checked;
    const rows = String(bhHost?.logs || '').split('\n').filter(Boolean).map(l => {
      const m = l.match(/^(\d{4}-\d\d-\d\dT[\d:]{8}Z) (.*)$/);
      return { at: m ? new Date(m[1]) : null, text: m ? m[2] : l };
    });
    rows.forEach(r => { r.bad = BH_BAD.test(r.text); });
    const bad = rows.filter(r => r.bad).length;
    $('#badn').textContent = bad ? `(${bad})` : '';
    const key = JSON.stringify([bhHost?.logs, q, badOnly]);
    if (key === bhDrawn) return;
    bhDrawn = key;
    const top = box.scrollTop, out = [];
    let last = '';
    for (const r of rows) {
      if ((badOnly && !r.bad) || (q && !r.text.toLowerCase().includes(q))) continue;
      const d = r.at ? r.at.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) : last;
      if (d !== last) { out.push(el('p', { class: 'day' }, d)); last = d; }
      out.push(el('p', { class: r.bad ? 'bad' : '' }, el('time', {}, r.at ? r.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : ''), el('span', {}, r.text)));
    }
    if (!out.length) out.push(el('p', { class: 'none' }, !rows.length ? 'Nothing logged yet. Lines show up here once the bot is running on its new host.' : q ? `No lines match "${q}".` : 'No problems in the log.'));
    box.replaceChildren(...out);
    box.scrollTop = bhStick ? box.scrollHeight : top;
  }
  function paintBot(h, cmds, err) {
    bhHost = h;
    const linked = !err && !!h?.last_seen && h.state !== 'offline' && Date.now() - new Date(h.last_seen).getTime() < 75e3;
    const on = linked && h.state === 'running';
    $('#app').dataset.s = !linked ? 'off' : on ? 'on' : h.state;
    $('#state').textContent = !linked ? 'Not connected' : on ? 'Online' : h.state === 'crashed' ? 'Crashed' : 'Stopped';
    $('#up').textContent = on && h.started_at ? `for ${bhFor(h.started_at)}` : !linked && h?.last_seen ? `last seen ${ago(h.last_seen)}` : '';
    const noTable = err && /bot_host|bot_commands|schema cache|does not exist/i.test(err.message || '');
    bhShow($('#text'), err ? (noTable ? 'The Bot control tables are missing. Run the latest supabase/setup.sql in the Supabase SQL Editor.' : friendly(err))
      : !h?.last_seen ? 'The bot hasn\'t connected to this page yet. On its host, set the main file to host.js and start the server.'
      : !linked ? 'The host\'s server is off. Start it on the host\'s site, then these buttons will work.'
      : h.state === 'crashed' ? 'It will start again by itself. The red lines below show what went wrong.'
      : on && h.crashes ? `It crashed ${h.crashes} time${h.crashes === 1 ? '' : 's'} before this and came back.` : '', !!err);
    const active = cmds.find(x => ['pending', 'running'].includes(x.status) && Date.now() - new Date(x.created_at).getTime() < 5 * 60e3);
    const off = linked && h.state === 'stopped';
    $$('[data-bot]').forEach(b => {
      const a = b.dataset.bot;
      b.hidden = (a === 'start' && !off) || (a === 'stop' && off);
      b.disabled = !linked || !!active || (a === 'restart' && off);
      b.textContent = active && active.action === a ? { start: 'Starting', stop: 'Stopping', restart: 'Restarting', update: 'Updating' }[a] : BH_NAMES[a];
    });
    if (bhWaiting) {
      const mine = cmds.find(x => x.id === bhWaiting);
      if (mine && ['done', 'error'].includes(mine.status)) { bhShow($('#note'), mine.result, mine.status === 'error'); bhWaiting = null; }
    }
    $('#version').textContent = h?.version ? `Running ${h.version}` : 'Shows once the bot connects.';
    const left = h?.host_login_at ? Math.ceil(14 - (Date.now() - new Date(h.host_login_at).getTime()) / 864e5) : null;
    const due = $('#login-due');
    due.textContent = left == null ? 'Wispbyte stops the bot if you don\'t log in every 14 days. Press the button after you log in and this will count down.'
      : left > 0 ? `Due in ${left} day${left === 1 ? '' : 's'}.` : 'Overdue. Log in now, or Wispbyte may stop the bot.';
    due.classList.toggle('due', left != null && left <= 3);
    paintLog();
    $('#cmds').replaceChildren(...(cmds.length ? cmds.map(x => el('li', {}, el('b', {}, BH_NAMES[x.action] || x.action), ' ', el('time', {}, ago(x.created_at)), el('br'),
      el('span', { class: x.status === 'error' ? 'bad' : '' }, x.result || (x.status === 'running' ? 'Working on it' : 'Waiting for the bot\'s host')))) : [el('li', {}, 'No buttons pressed yet.')]));
  }

  $$('[data-bot]').forEach(b => b.addEventListener('click', () => {
    const action = b.dataset.bot;
    if (action === 'stop' && !confirm('Stop the bot? Tickets, welcomes and commands won\'t work until you press Start.')) return;
    busy(b, async () => {
      const { data, error } = await sb.from('bot_commands').insert({ action }).select('id').single();
      if (error) return bhShow($('#note'), friendly(error), true);
      bhWaiting = data.id;
      bhShow($('#note'), '');
    }).then(pollBot);
  }));
  $('#login-btn').addEventListener('click', e => busy(e.currentTarget, async () => {
    const { error } = await sb.from('bot_host').update({ host_login_at: new Date().toISOString() }).eq('id', 'rushed');
    if (error) toast(friendly(error), true); else toast('Saved. Next login due in 14 days.');
  }).then(pollBot));
  $('#q').addEventListener('input', paintLog);
  $('#bad').addEventListener('change', paintLog);
  $('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(bhHost?.logs || ''); toast('Log copied.'); } catch { toast('Couldn\'t copy. Select the lines and copy them instead.', true); }
  });
  const box = $('#log');
  box.addEventListener('scroll', () => { bhStick = box.scrollHeight - box.scrollTop - box.clientHeight < 40; $('#jump').hidden = bhStick; });
  $('#jump').addEventListener('click', () => { box.scrollTop = box.scrollHeight; });
  document.addEventListener('visibilitychange', pollBot);

  /* ---------- AI apps (MCP) ---------- */
  $('#mcp-url').textContent = `${CFG.supabaseUrl}/functions/v1/bot-mcp`;
  $('#mcp-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#mcp-url').textContent); toast('Address copied.'); } catch { toast('Couldn\'t copy. Select the address and copy it instead.', true); }
  });
  $('#mcp-key').addEventListener('click', e => {
    const name = prompt('Which app is this key for?');
    if (!name?.trim()) return;
    busy(e.currentTarget, async () => {
      const { data: { session } } = await sb.auth.getSession();
      const res = await fetch(`${CFG.supabaseUrl}/functions/v1/bot-mcp/key`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseAnonKey, Authorization: `Bearer ${session?.access_token}` }, body: JSON.stringify({ name }) }).catch(() => null);
      const out = await res?.json().catch(() => null);
      if (!res?.ok) return toast(out?.error_description || 'The key couldn\'t be made. Try again.', true);
      $('#mcp-header').textContent = `Authorization: Bearer ${out.key}`;
      $('#mcp-new').hidden = false;
      await paintApps();
    });
  });
  $('#mcp-key-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#mcp-header').textContent); toast('Header copied.'); } catch { toast('Couldn\'t copy. Select the header and copy it instead.', true); }
  });
  $('#mcp-key-done').addEventListener('click', () => { $('#mcp-header').textContent = ''; $('#mcp-new').hidden = true; });
  async function paintApps() {
    const { data, error } = await sb.from('mcp_grants').select('id,client_name,created_at,last_used_at,profiles(username)').order('created_at', { ascending: false }).limit(20);
    $('#mcp-list').replaceChildren(...(error ? [el('li', {}, 'Connections couldn\'t be loaded.')] : data.map(g => {
      const off = el('button', { type: 'button', class: 'link' }, 'Disconnect');
      off.addEventListener('click', () => {
        if (!confirm(`Disconnect ${g.client_name} for ${g.profiles?.username || 'this Founder'}?`)) return;
        busy(off, async () => {
          const { error: e } = await sb.from('mcp_grants').delete().eq('id', g.id);
          if (e) toast(friendly(e), true); else toast('Disconnected.');
          await paintApps();
        });
      });
      return el('li', {}, el('b', {}, `${g.client_name}, ${g.profiles?.username || 'Founder'}`), ' ', el('time', {}, g.last_used_at ? `used ${ago(g.last_used_at)}` : 'not used yet'), el('br'), off);
    })));
  }

  /* ---------- sign in ---------- */
  // Uses the same accounts as the dashboard. Discord always returns to the dashboard address
  // (the one allowed in Supabase), which then sends the person back here.
  $('#discord').addEventListener('click', e => busy(e.currentTarget, async () => {
    try { localStorage.setItem('rushed-return-bot', String(Date.now())); } catch {}
    const { error } = await sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: new URL('../dashboard/', location.href).href } });
    if (error) bhShow($('#gate-err'), friendly(error), true);
  }));
  $('#login').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.currentTarget;
    busy(f.querySelector('button'), async () => {
      const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      if (error) return bhShow($('#gate-err'), friendly(error), true);
      f.reset();
      await open();
    });
  });
  const signOut = async () => { await sb.auth.signOut({ scope: 'local' }); bhHost = null; await open(); };
  $('#out').addEventListener('click', signOut);
  $('#gate-out').addEventListener('click', signOut);

  async function open() {
    const { data: { session } } = await sb.auth.getSession();
    let me = null, error = null;
    if (session) ({ data: me, error } = await sb.from('profiles').select('username,role,status').eq('id', session.user.id).maybeSingle());
    const ok = !!me && me.role === 'founder' && me.status === 'approved';
    $('#app').hidden = !ok;
    $('#gate').hidden = ok;
    $('#gate-in').hidden = !!session;
    $('#gate-out').hidden = !session;
    $('#gate-text').textContent = !session ? 'Sign in with your Founder account.' : `${me ? me.username : 'This account'} isn't a Founder, so it can't control the bot.`;
    if (error) $('#gate-text').textContent = 'Your account couldn\'t be checked.';
    bhShow($('#gate-err'), error ? friendly(error) : '', true);
    if (ok) {
      // Someone came here from an AI app to sign in, so send them on to the approval page
      try {
        const c = JSON.parse(sessionStorage.getItem('rushed-connect') || 'null');
        sessionStorage.removeItem('rushed-connect');
        if (c && Date.now() - c.t < 15 * 60e3 && c.q.startsWith('?')) return location.replace(`connect/${c.q}`);
      } catch {}
      $('#me').textContent = me.username; pollBot(); paintApps();
    } else clearTimeout(bhTimer);
  }
  open();
})();
