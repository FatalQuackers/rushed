// Sign-in for MCP apps: OAuth with PKCE, or a key made on the bot site
import { b64u, db, enc, type Founder, founder, inS, json, KEY, oauthError, q, random, sha, SITE, siteFounder, unb64u } from './core.ts';

const ACCESS_S = 3600, REFRESH_S = 60 * 86400, CODE_S = 300, KEY_S = 90 * 86400;
const hmacKey = () => crypto.subtle.importKey('raw', enc.encode(`bot-mcp-client:${KEY}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

// ---------- OAuth ----------
// Any MCP app can connect. Web addresses must be https, except on the person's own computer.
// Apps not on the KNOWN list get a clear warning on the approval page before anything is allowed.
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
const KNOWN = ['claude.ai', 'claude.com', 'chatgpt.com', 'chat.openai.com', 'vscode.dev', 'insiders.vscode.dev', 'www.cursor.com', 'cursor.com'];
const KNOWN_APPS = ['cursor:', 'vscode:', 'vscode-insiders:', 'windsurf:', 'zed:'];
const NEVER = ['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'filesystem:', 'view-source:', 'ftp:', 'ws:', 'wss:', 'mailto:', 'intent:'];
export function allowedRedirect(uri: string) {
  try {
    const u = new URL(uri);
    if (u.username || u.password || u.hash || NEVER.includes(u.protocol)) return false;
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') return LOCAL.includes(u.hostname);
    return /^[a-z][a-z0-9+.-]{1,40}:\/\S+$/i.test(uri);
  } catch { return false; }
}
function goesTo(uri: string) {
  const u = new URL(uri);
  if (u.protocol === 'https:') return { host: u.host, known: KNOWN.includes(u.host) };
  if (u.protocol === 'http:') return { host: 'an app on this computer', known: true };
  return { host: `the ${u.protocol.slice(0, -1)} app`, known: KNOWN_APPS.includes(u.protocol) };
}
// Client IDs are signed instead of stored, so nobody can fill the database by registering.
export async function register(req: Request) {
  const b = await req.json().catch(() => null);
  const uris = b?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 20 || !uris.every((u: unknown) => typeof u === 'string' && u.length < 500 && allowedRedirect(u)))
    return oauthError('invalid_redirect_uri', 'Each redirect address must be https, a localhost address, or an app link.');
  const name = String(b.client_name || '').replace(/[^\w .()-]/g, '').trim().slice(0, 40) || 'AI app';
  const body = b64u(enc.encode(JSON.stringify({ n: name, r: uris })));
  const sig = b64u(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(body))));
  return json({ client_id: `${body}.${sig}`, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, 201);
}
async function readClient(id: unknown): Promise<{ n: string; r: string[] } | null> {
  try {
    const [body, sig] = String(id).split('.');
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(), unb64u(sig), enc.encode(body)))) return null;
    return JSON.parse(new TextDecoder().decode(unb64u(body)));
  } catch { return null; }
}
const redirectOk = (client: { r: string[] }, uri: string) => allowedRedirect(uri) && client.r.some(r => {
  if (r === uri) return true;
  // Desktop apps pick a new port each time (RFC 8252)
  try { const a = new URL(r), b = new URL(uri); return a.protocol === 'http:' && b.protocol === 'http:' && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search; } catch { return false; }
});

// Called by the approval page with the Founder's own site login
export async function approve(req: Request) {
  const me = await siteFounder(req);
  if (!me) return oauthError('access_denied', 'Only Founders can connect an app.', 403);
  const b = await req.json().catch(() => ({}));
  const client = await readClient(b.client_id);
  if (!client || !redirectOk(client, String(b.redirect_uri))) return oauthError('invalid_request', 'This link is not valid. Start again from your app.');
  if (b.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(String(b.code_challenge))) return oauthError('invalid_request', 'This link is not valid. Start again from your app.');
  if (b.check) return json({ name: client.n, ...goesTo(String(b.redirect_uri)), username: me.username });
  await db(`mcp_secrets?expires_at=lt.${q(new Date().toISOString())}`, 'DELETE', undefined, 'return=minimal');
  const [grant] = await db('mcp_grants', 'POST', { user_id: me.id, client_name: client.n });
  const code = random();
  await db('mcp_secrets', 'POST', { hash: await sha(code), kind: 'code', grant_id: grant.id, challenge: b.code_challenge, redirect_uri: b.redirect_uri, client_hash: await sha(String(b.client_id)), expires_at: inS(CODE_S) });
  const to = new URL(b.redirect_uri);
  to.searchParams.set('code', code);
  if (b.state) to.searchParams.set('state', String(b.state));
  to.searchParams.set('iss', SITE);
  return json({ redirect: to.href });
}

async function issue(grant_id: string, client_hash: string) {
  const access = random(), refresh = random();
  await db('mcp_secrets', 'POST', [
    { hash: await sha(access), kind: 'access', grant_id, client_hash, expires_at: inS(ACCESS_S) },
    { hash: await sha(refresh), kind: 'refresh', grant_id, client_hash, expires_at: inS(REFRESH_S) },
  ], 'return=minimal');
  return json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_S, refresh_token: refresh, scope: 'bot' });
}
export async function token(req: Request) {
  const raw = await req.text();
  let f: URLSearchParams;
  try { f = (req.headers.get('content-type') || '').includes('json') ? new URLSearchParams(JSON.parse(raw)) : new URLSearchParams(raw); }
  catch { return oauthError('invalid_request', 'Could not read that.'); }
  // Some apps send their ID in the Basic header instead
  let basic = '';
  try { basic = decodeURIComponent(atob((req.headers.get('authorization') || '').match(/^Basic\s+(\S+)$/i)?.[1] || '').split(':')[0]); } catch { /* not Basic */ }
  const type = f.get('grant_type'), clientId = f.get('client_id') || basic;
  if (!(await readClient(clientId))) return oauthError('invalid_client', 'Unknown client.', 401);
  const client_hash = await sha(clientId);
  const now = q(new Date().toISOString());
  if (type === 'authorization_code') {
    // Deleting it is what claims it, so a code can only be used once
    const [c] = await db(`mcp_secrets?hash=eq.${await sha(f.get('code') || '')}&kind=eq.code&expires_at=gt.${now}`, 'DELETE');
    if (!c || c.client_hash !== client_hash || c.redirect_uri !== f.get('redirect_uri') || c.challenge !== (await sha(f.get('code_verifier') || '')))
      return oauthError('invalid_grant', 'That sign-in expired. Connect again.');
    return issue(c.grant_id, client_hash);
  }
  if (type === 'refresh_token') {
    const hash = await sha(f.get('refresh_token') || '');
    const [r] = await db(`mcp_secrets?hash=eq.${hash}&kind=eq.refresh&expires_at=gt.${now}&select=*,mcp_grants(user_id)`);
    if (!r || r.client_hash !== client_hash || !(await founder(r.mcp_grants.user_id))) return oauthError('invalid_grant', 'Connect again.');
    // The old token works for one more minute, in case the app never got the new one
    await db(`mcp_secrets?hash=eq.${hash}&expires_at=gt.${q(inS(60))}`, 'PATCH', { expires_at: inS(60) }, 'return=minimal');
    return issue(r.grant_id, client_hash);
  }
  return oauthError('unsupported_grant_type', 'Not supported.');
}


// For apps that can't sign in through a browser: a key to paste in as the Bearer token.
export async function makeKey(req: Request) {
  const me = await siteFounder(req);
  if (!me) return oauthError('access_denied', 'Only Founders can make a key.', 403);
  const b = await req.json().catch(() => ({}));
  const name = String(b.name || '').replace(/[^\w .()-]/g, '').trim().slice(0, 30) || 'App';
  const [grant] = await db('mcp_grants', 'POST', { user_id: me.id, client_name: `${name} (key)` });
  const key = random();
  await db('mcp_secrets', 'POST', { hash: await sha(key), kind: 'access', grant_id: grant.id, client_hash: 'key', expires_at: inS(KEY_S) }, 'return=minimal');
  return json({ key, expires: inS(KEY_S) });
}

export async function signedIn(req: Request): Promise<Founder | null> {
  const t = (req.headers.get('authorization') || '').match(/^Bearer\s+([\w-]{43})$/i)?.[1];
  if (!t) return null;
  const [row] = await db(`mcp_secrets?hash=eq.${await sha(t)}&kind=eq.access&expires_at=gt.${q(new Date().toISOString())}&select=grant_id,mcp_grants(user_id,client_name)`);
  const me = row ? await founder(row.mcp_grants.user_id, row.mcp_grants.client_name) : null;
  if (me) await db(`mcp_grants?id=eq.${row.grant_id}`, 'PATCH', { last_used_at: new Date().toISOString() }, 'return=minimal');
  return me;
}

