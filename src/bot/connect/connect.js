// Approval page for AI apps (supabase/functions/bot-mcp).
(async () => {
  'use strict';
  const $ = s => document.querySelector(s);
  const CFG = window.RUSHED_DASH || {};
  const fail = t => { $('#text').textContent = 'The app wasn\'t connected.'; $('#ask').hidden = true; $('#err').textContent = t; $('#err').hidden = false; };
  if (window.top !== window.self) return fail('Open this page in its own tab.');
  if (!window.supabase || !CFG.supabaseUrl) return fail('This page couldn\'t load. Refresh to try again.');
  const p = new URLSearchParams(location.search);
  if (!p.get('client_id')) return fail('Start from your app: add the bot\'s address there, then connect.');

  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    // Sign in on the bot site first. It sends the person back here.
    try { sessionStorage.setItem('rushed-connect', JSON.stringify({ q: location.search, t: Date.now() })); } catch {}
    return location.replace('../');
  }
  const send = async check => {
    const { data } = await sb.auth.getSession();
    const res = await fetch(`${CFG.supabaseUrl}/functions/v1/bot-mcp/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}`, apikey: CFG.supabaseAnonKey },
      body: JSON.stringify({ check, client_id: p.get('client_id'), redirect_uri: p.get('redirect_uri'), code_challenge: p.get('code_challenge'), code_challenge_method: p.get('code_challenge_method'), state: p.get('state') }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error_description || 'Something went wrong. Try again.');
    return out;
  };
  try {
    const c = await send(true);
    $('#text').textContent = `${c.name} wants to use the RUSHED bot as ${c.username}. It will be able to:`;
    $('#dest').textContent = `You'll go back to ${c.host}. Only allow this if you just started connecting it yourself.`;
    if (!c.known) {
      // Anyone can call their app anything, so for apps we don't recognise the address is what counts
      $('#text').textContent = `An app at ${c.host} wants to use the RUSHED bot as ${c.username}. It calls itself "${c.name}", but we don't recognise that address. It would be able to:`;
      $('#sure-text').textContent = `I know and trust ${c.host}`;
      $('#sure').hidden = false; $('#yes').disabled = true;
      $('#sure-box').addEventListener('change', e => { $('#yes').disabled = !e.target.checked; });
    }
    $('#ask').hidden = false;
  } catch (e) { return fail(/fetch/i.test(e.message) ? 'Couldn\'t reach the server. Try again.' : e.message); }
  $('#yes').addEventListener('click', async () => {
    $('#yes').disabled = true;
    try {
      const to = (await send(false)).redirect;
      if (/^\s*(javascript|data|vbscript):/i.test(to)) throw new Error('That address isn\'t allowed.');
      location.replace(to);
      if (!/^https?:/i.test(to)) { $('#text').textContent = 'Done. You can go back to your app and close this page.'; $('#ask').hidden = true; }
    } catch (e) { fail(e.message); }
  });
})();
