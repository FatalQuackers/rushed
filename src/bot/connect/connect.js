// Approval page for the Claude connector (supabase/functions/bot-mcp).
(async () => {
  'use strict';
  const $ = s => document.querySelector(s);
  const CFG = window.RUSHED_DASH || {};
  const fail = t => { $('#text').textContent = 'Claude wasn\'t connected.'; $('#ask').hidden = true; $('#err').textContent = t; $('#err').hidden = false; };
  if (window.top !== window.self) return fail('Open this page in its own tab.');
  if (!window.supabase || !CFG.supabaseUrl) return fail('This page couldn\'t load. Refresh to try again.');
  const p = new URLSearchParams(location.search);
  if (!p.get('client_id')) return fail('Start from Claude: add the connector there, then press Connect.');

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
    $('#dest').textContent = `You'll go back to ${c.host}. Only allow this if you just pressed Connect in Claude yourself.`;
    $('#ask').hidden = false;
  } catch (e) { return fail(/fetch/i.test(e.message) ? 'Couldn\'t reach the server. Try again.' : e.message); }
  $('#yes').addEventListener('click', async () => {
    $('#yes').disabled = true;
    try { location.replace((await send(false)).redirect); } catch (e) { fail(e.message); }
  });
})();
