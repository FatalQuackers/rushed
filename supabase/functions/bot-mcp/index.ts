// RUSHED bot connector: an MCP server so Founders can run the bot and edit its code from any AI app,
// plus the code editor behind rushedstudio.xyz/bot/code/.
// Founder status is checked again on every request, so removing someone's role cuts them off at once.
// Secrets: RUSHED_GITHUB_TOKEN (fine-grained, only this repo, "Contents: read and write").
import { CORS, json, SELF, SITE, siteFounder } from './core.ts';
import { approve, makeKey, register, signedIn, token } from './oauth.ts';
import { blob, branchOf, editCode, gh, Oops, pathOf, TEXT, tree } from './github.ts';
import { call, TOOLS } from './tools.ts';

// ---------- The code editor on the bot site ----------
async function code(req: Request) {
  const me = await siteFounder(req);
  if (!me) return json({ error: 'Only Founders can edit the code. Sign in again.' }, 403);
  const b = await req.json().catch(() => ({}));
  try {
    const branch = branchOf(b.branch);
    if (b.action === 'list') return json({ files: (await tree(branch)).map(f => ({ path: f.path, sha: f.sha, size: f.size, text: TEXT.test(f.path) && (f.size || 0) <= 1_000_000 })) });
    if (b.action === 'read') {
      const path = pathOf(b.path), f = (await tree(branch)).find(x => x.path === path);
      if (!f) throw new Oops(`${path} isn't there any more.`);
      if (!TEXT.test(path) || (f.size || 0) > 1_000_000) throw new Oops(`${path} can't be opened as text.`);
      return json({ text: await blob(f.sha), sha: f.sha });
    }
    if (b.action === 'save') {
      // Every change must say which version it started from
      if (!Array.isArray(b.changes) || b.changes.some((c: any) => c?.base_sha === undefined)) throw new Oops('Reload the page and try again.');
      const r = await editCode(b, me);
      const now = new Map((await tree(r?.sha || branch)).map(f => [f.path, f.sha]));
      return json({ commit: r?.sha.slice(0, 7) || null, shas: Object.fromEntries(b.changes.map((c: any) => [c.path, now.get(c.path) || null])) });
    }
    if (b.action === 'history') return json({ commits: (await gh(`commits?sha=${branch}&per_page=20${b.path ? `&path=${encodeURIComponent(pathOf(b.path))}` : ''}`)).map((c: any) => ({ sha: c.sha, at: c.commit.author.date, message: c.commit.message.split('\n')[0] })) });
    throw new Oops('Unknown action.');
  } catch (e) {
    if (!(e instanceof Oops)) console.error('code', e);
    return json({ error: e instanceof Oops ? e.message : 'Something went wrong. Try again.' }, 400);
  }
}

// ---------- MCP ----------
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
async function answer(m: any, me: NonNullable<Awaited<ReturnType<typeof signedIn>>>) {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
  if (m.id === undefined) return null; // a notification
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
  if (m.method === 'initialize') return ok({ protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'rushed-bot', title: 'RUSHED bot', version: '1.1.0' }, instructions: 'Runs the RUSHED Discord bots and edits their code. To change the bot: read the file, edit_code on branch "bot", then bot_control "update", then check bot_logs for errors. Ask before stopping the bot or deleting files.' });
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') return ok({ tools: TOOLS });
  if (m.method === 'tools/call') {
    try {
      return ok({ content: [{ type: 'text', text: await call(String(m.params?.name), m.params?.arguments || {}, me) }] });
    } catch (e) {
      if (!(e instanceof Oops)) console.error('tool', m.params?.name, e);
      return ok({ content: [{ type: 'text', text: e instanceof Oops ? e.message : 'Something went wrong. Try again.' }], isError: true });
    }
  }
  return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } };
}
async function mcp(req: Request) {
  const me = await signedIn(req);
  if (!me) return json({ error: 'invalid_token' }, 401, { 'WWW-Authenticate': `Bearer resource_metadata="${SELF}/.well-known/oauth-protected-resource"` });
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, { Allow: 'POST' });
  const m = await req.json().catch(() => null);
  if (Array.isArray(m)) { // older apps can send several at once
    if (!m.length || m.length > 20) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }, 400);
    const out = [];
    for (const x of m) { const r = await answer(x, me); if (r) out.push(r); }
    return out.length ? json(out) : json(null, 202);
  }
  const r: any = await answer(m, me);
  return r ? json(r, r.error?.code === -32600 ? 400 : 200) : json(null, 202);
}

const META = { issuer: SITE, authorization_endpoint: `${SITE}/bot/connect/`, token_endpoint: `${SELF}/token`, registration_endpoint: `${SELF}/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['bot'], authorization_response_iss_parameter_supported: true };

export async function handle(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const path = new URL(req.url).pathname.replace(/^.*?\/bot-mcp/, '').replace(/\/+$/, '');
  const post = req.method === 'POST';
  try {
    if (path.startsWith('/.well-known/oauth-protected-resource')) return json({ resource: SELF, authorization_servers: [SITE], scopes_supported: ['bot'], bearer_methods_supported: ['header'], resource_name: 'RUSHED bot' });
    if (path === '/.well-known/oauth-authorization-server') return json(META);
    if (path === '/register' && post) return await register(req);
    if (path === '/approve' && post) return await approve(req);
    if (path === '/token' && post) return await token(req);
    if (path === '/key' && post) return await makeKey(req);
    if (path === '/code' && post) return await code(req);
    if (path === '') return await mcp(req);
    return json({ error: 'not_found' }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: 'server_error', error_description: 'Something went wrong. Try again.' }, 500);
  }
}
Deno.serve(handle);
