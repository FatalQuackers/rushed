// Code editor on the bot site. Reads and saves through supabase/functions/bot-mcp (/code),
// which checks that the person is a Founder and refuses broken code, secrets and overwritten work.
(async () => {
  'use strict';
  const $ = s => document.querySelector(s);
  const CFG = window.RUSHED_DASH || {};
  const gate = t => { $('#gate-text').textContent = t; $('#gate').hidden = false; $('#ed').hidden = true; };
  if (!window.supabase || !window.CodeMirror || !CFG.supabaseUrl) return gate('This page couldn\'t load. Refresh to try again.');
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v); n.append(...kids); return n; };
  const note = (t, err) => { const n = $('#note'); n.textContent = t || ''; n.hidden = !t; n.className = `msg ${err ? 'err' : 'ok'}`; };

  async function api(body) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('You\'ve been signed out. Open the bot page in another tab, sign in, then try again.');
    let res;
    try {
      res = await fetch(`${CFG.supabaseUrl}/functions/v1/bot-mcp/code`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseAnonKey, Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ branch, ...body }) });
    } catch { throw new Error('Couldn\'t reach the server. Check your connection. Your changes are still here.'); }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || out.error_description || 'Something went wrong. Try again.');
    return out;
  }

  // One entry per opened file: { path, sha, was, doc, crlf, gone }. sha is null for a new file.
  let branch = 'bot', cm = null, open = null, turn = 0, saving = false, failed = false;
  const lists = { bot: null, main: null }, drafts = { bot: new Map(), main: new Map() };
  const changed = d => d.gone || d.sha === null || d.doc.getValue() !== d.was;
  const dirty = b => [...drafts[b].values()].filter(changed);
  const modeOf = p => /\.(m?js|cjs)$/i.test(p) ? 'javascript' : /\.ts$/i.test(p) ? 'text/typescript' : /\.json$/i.test(p) ? 'application/json' : /\.html?$/i.test(p) ? 'htmlmixed' : /\.css$/i.test(p) ? 'css' : /\.md$/i.test(p) ? 'markdown' : /\.sql$/i.test(p) ? 'text/x-pgsql' : /\.ya?ml$/i.test(p) ? 'yaml' : /\.(svg|xml)$/i.test(p) ? 'xml' : null;
  const draft = (path, sha, text) => { const crlf = text.includes('\r\n'), was = text.replace(/\r\n?/g, '\n'); return { path, sha, was, crlf, gone: false, doc: CodeMirror.Doc(was, modeOf(path)) }; };

  function paint() {
    const find = $('#filter').value.trim().toLowerCase(), list = $('#files'), top = list.scrollTop, out = [];
    const all = new Map((lists[branch] || []).map(f => [f.path, f]));
    drafts[branch].forEach(d => { if (d.sha === null) all.set(d.path, { path: d.path, text: true }); });
    let dir = '';
    const depth = p => p.includes('/') ? 1 : 0;
    for (const f of [...all.values()].sort((a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path))) {
      if (find && !f.path.toLowerCase().includes(find)) continue;
      const cut = f.path.lastIndexOf('/'), d = cut < 0 ? '' : f.path.slice(0, cut), dr = drafts[branch].get(f.path);
      if (d !== dir) { out.push(el('li', { class: 'dir' }, d)); dir = d; }
      const b = el('button', { type: 'button', disabled: !f.text, title: f.text ? f.path : 'Not a text file', 'aria-current': open?.path === f.path ? 'true' : false }, f.path.slice(cut + 1));
      if (dr && changed(dr)) b.append(el('span', { class: 'mark' }, dr.gone ? 'deleted' : dr.sha === null ? 'new' : 'edited'));
      b.addEventListener('click', () => show(f.path));
      out.push(el('li', {}, b));
    }
    if (failed && !lists[branch]) { const again = el('button', { type: 'button' }, 'Try again'); again.addEventListener('click', load); out.push(el('li', {}, again)); }
    if (!all.size || !out.length) out.unshift(el('li', { class: 'dir' }, lists[branch] ? 'No files match.' : failed ? 'Files couldn\'t be loaded.' : 'Loading files…'));
    list.replaceChildren(...out);
    list.scrollTop = top;
    bar();
  }
  function bar() {
    const n = dirty(branch).length, other = dirty(branch === 'bot' ? 'main' : 'bot').length;
    $('#changed').textContent = (n ? `${n} file${n === 1 ? '' : 's'} changed.` : 'No changes yet.') + (other ? ` ${other} unsaved in ${branch === 'bot' ? 'Website' : 'Bot'}.` : '');
    $('#save-btn').disabled = $('#save-go').disabled = !n || saving;
    $('#save-go').hidden = branch !== 'bot';
    $('#save-btn').textContent = branch === 'bot' ? 'Save' : 'Save and publish';
    const d = open, ch = d && changed(d);
    $('#path').textContent = d ? d.path : 'No file open';
    $('#flag').textContent = !d ? '' : d.gone ? 'Will be deleted when you save' : ch ? (d.sha === null ? 'New file' : 'Edited') : '';
    $('#find').hidden = !d; $('#revert').hidden = !ch; $('#del').hidden = !d || d.gone || d.sha === null;
    $('#revert').textContent = d?.sha === null ? 'Remove new file' : 'Undo my changes';
  }
  function mount(d) {
    open = d;
    if (!cm) {
      $('#empty').hidden = true;
      cm = CodeMirror($('#code'), { theme: 'rushed', lineNumbers: true, indentUnit: 2, tabSize: 2, matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true, inputStyle: 'contenteditable', spellcheck: false, extraKeys: { 'Ctrl-S': () => $('#msg').focus(), 'Cmd-S': () => $('#msg').focus(), 'Ctrl-/': 'toggleComment', 'Cmd-/': 'toggleComment', Tab: c => c.somethingSelected() ? c.indentSelection('add') : c.replaceSelection('  ', 'end'), 'Shift-Tab': 'indentLess', Esc: c => c.getInputField().blur() } });
      let t; cm.on('change', () => { clearTimeout(t); t = setTimeout(paint, 150); });
    }
    cm.getWrapperElement().hidden = !d;
    $('#empty').hidden = !!d;
    if (d) { cm.swapDoc(d.doc); cm.setOption('readOnly', d.gone); cm.refresh(); }
    paint();
  }
  async function show(path) {
    $('#side').classList.remove('open'); $('#files-btn').setAttribute('aria-expanded', 'false');
    const have = drafts[branch].get(path);
    if (have) return mount(have);
    const mine = ++turn, b = branch;
    $('#path').textContent = `Opening ${path}…`;
    try {
      const f = await api({ action: 'read', path });
      const d = drafts[b].get(path) || draft(path, f.sha, f.text);
      drafts[b].set(path, d);
      if (mine === turn && b === branch) { mount(d); note(''); }
    } catch (e) { if (mine === turn) { note(e.message, true); bar(); } }
  }
  async function load() {
    const b = branch;
    failed = false; paint();
    try { lists[b] = (await api({ action: 'list' })).files; note(''); } catch (e) { failed = true; note(e.message, true); }
    if (b === branch) paint();
  }

  async function save(andUpdate) {
    const list = dirty(branch), message = $('#msg').value.trim(), b = branch;
    if (!list.length || saving) return;
    if (!message) { $('#msg').focus(); return note('Write a few words about what you changed, then save.', true); }
    const gone = list.filter(d => d.gone).map(d => d.path);
    if (gone.length && !confirm(`This deletes ${gone.join(', ')}. Continue?`)) return;
    if (b === 'main' && !confirm('This publishes to rushedstudio.xyz straight away. Continue?')) return;
    const sent = list.map(d => ({ d, text: d.doc.getValue() }));
    saving = true; bar(); note('Saving…');
    try {
      const r = await api({ action: 'save', message, changes: sent.map(({ d, text }) => d.gone ? { path: d.path, base_sha: d.sha, delete: true } : { path: d.path, base_sha: d.sha, content: d.crlf ? text.replace(/\n/g, '\r\n') : text }) });
      for (const { d, text } of sent) {
        if (d.gone) { drafts[b].delete(d.path); if (open === d) mount(null); } else { d.sha = r.shas[d.path]; d.was = text; }
      }
      $('#msg').value = '';
      note(b === 'main' ? `Saved as ${r.commit}. The website updates in about a minute.` : `Saved as ${r.commit}. ${andUpdate ? 'Updating the bot…' : 'Press Update on the bot page to put it live.'}`);
      const now = await api({ action: 'list' }).catch(() => null);
      if (now && b === branch) lists[b] = now.files;
      if (andUpdate) await update(r.commit);
    } catch (e) { note(e.message, true); }
    saving = false; paint();
  }
  async function update(commit) {
    const { data: h } = await sb.from('bot_host').select('last_seen,state').eq('id', 'rushed').maybeSingle();
    if (!h?.last_seen || h.state === 'offline' || Date.now() - new Date(h.last_seen) > 75e3) return note(`Saved as ${commit}, but the bot's host is off. Start it on Wispbyte, and it will load the new code.`, true);
    const { data, error } = await sb.from('bot_commands').insert({ action: 'update' }).select('id').single();
    if (error) return note(`Saved as ${commit}, but the update couldn't be sent. Press Update on the bot page.`, true);
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 1500));
      const { data: c } = await sb.from('bot_commands').select('status,result').eq('id', data.id).maybeSingle();
      if (c?.status === 'error') return note(`Saved as ${commit}, but the update failed: ${c.result}`, true);
      if (c?.status !== 'done') continue;
      // Give it a moment, then make sure it stayed up on the new code
      await new Promise(r => setTimeout(r, 12000));
      const { data: n } = await sb.from('bot_host').select('state').eq('id', 'rushed').maybeSingle();
      return n?.state === 'running' ? note(`${c.result} The bot is online.`) : note('The new code is live, but the bot crashed. Check the log on the bot page, then fix it here or undo the change.', true);
    }
    note(`Saved as ${commit}. The bot is taking a while, so check the bot page.`);
  }

  document.querySelectorAll('[data-branch]').forEach(b => b.addEventListener('click', () => {
    if (saving || branch === b.dataset.branch) return;
    branch = b.dataset.branch; turn++;
    document.querySelectorAll('[data-branch]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    note(''); if (cm) mount(null); else open = null;
    if (lists[branch]) paint(); else load();
  }));
  $('#files-btn').addEventListener('click', () => $('#files-btn').setAttribute('aria-expanded', String($('#side').classList.toggle('open'))));
  $('#filter').addEventListener('input', paint);
  $('#new').addEventListener('click', () => {
    const path = (prompt('File name, such as commands/hello.js') || '').trim().replace(/^\/+/, '');
    if (!path) return;
    if ((lists[branch] || []).some(f => f.path === path) || drafts[branch].has(path)) return show(path);
    const d = draft(path, null, '');
    drafts[branch].set(path, d);
    $('#side').classList.remove('open'); mount(d); cm.focus();
  });
  $('#find').addEventListener('click', () => { cm.focus(); cm.execCommand('findPersistent'); });
  $('#revert').addEventListener('click', () => {
    const d = open;
    if (d.sha === null) { if (d.doc.getValue() && !confirm(`Remove ${d.path}?`)) return; drafts[branch].delete(d.path); return mount(null); }
    if (d.gone) { d.gone = false; return mount(d); }
    if (confirm(`Undo all your changes to ${d.path}?`)) { d.doc.setValue(d.was); mount(d); }
  });
  $('#del').addEventListener('click', () => { open.gone = true; mount(open); });
  $('#save').addEventListener('submit', e => { e.preventDefault(); save(false); });
  $('#save-go').addEventListener('click', () => save(true));
  addEventListener('beforeunload', e => { if (dirty('bot').length || dirty('main').length) e.preventDefault(); });

  const { data: { session } } = await sb.auth.getSession();
  if (!session) return location.replace('../');
  const { data: me } = await sb.from('profiles').select('role,status').eq('id', session.user.id).maybeSingle();
  if (me?.role !== 'founder' || me.status !== 'approved') return gate('Only Founders can edit the code.');
  $('#gate').hidden = true; $('#ed').hidden = false;
  load();
})();
