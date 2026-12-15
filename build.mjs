// Builds the static site: copies src/ into dist/, fetches live Roblox data
// for the founders and studio branches (groups + public games), and fills
// <!-- @head --> <!-- @header --> <!-- @team --> <!-- @branches --> <!-- @branch_games --> <!-- @footer -->.
import { rmSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src');
const dist = join(root, 'dist');
const partialsDir = join(src, '_partials');
const VERSION = '59'; // bump to make browsers fetch fresh CSS/JS

// Read public Supabase settings from src/dashboard/config.js so build & live site stay in sync.
const dashConfigText = existsSync(join(src, 'dashboard', 'config.js'))
  ? readFileSync(join(src, 'dashboard', 'config.js'), 'utf8')
  : '';
const SUPABASE_URL = (dashConfigText.match(/supabaseUrl\s*:\s*['"]([^'"]+)['"]/) || [])[1] || '';
const SUPABASE_ANON_KEY = (dashConfigText.match(/supabaseAnonKey\s*:\s*['"]([^'"]+)['"]/) || [])[1] || '';

const FOUNDERS = [
  { username: 'SHARKDEV_ALT2', robloxUsername: 'SHARKDEV_ALT2', role: 'Founder', branch: 'To have Fun!!', color: 'red',
    bio: 'Co-runs RUSHED and leads To have Fun!!, one of our dev groups.', fallbackUrl: 'https://www.roblox.com/search/users?keyword=SHARKDEV_ALT2' },
  { username: 'FatalQuackers', robloxUsername: 'kianmeister', role: 'Founder', branch: 'Toaster Productionz', color: 'purple',
    bio: 'Co-runs RUSHED and leads Toaster Productionz, the group behind Sunkun.', fallbackUrl: 'https://www.roblox.com/users/489642564/profile' },
];

const BRANCH_CONFIG = [
  {
    id: '35022311',
    url: 'https://www.roblox.com/communities/35022311/Toaster-Productionz#!/about',
    fallbackName: 'Toaster Productionz',
    fallbackOwner: 'FatalQuackers',
    displayOwner: 'FatalQuackers',
    fallbackDesc: 'One of the RUSHED dev groups.',
  },
  {
    id: '1054269862',
    url: 'https://www.roblox.com/communities/1054269862/To-have-Fun#!/about',
    fallbackName: 'To have Fun!!',
    fallbackOwner: 'SHARKDEV_ALT2',
    fallbackDesc: 'One of the RUSHED dev groups.',
  },
  {
    id: '947307338',
    url: 'https://www.roblox.com/communities/947307338/Mine-Ccu#!/about',
    fallbackName: 'Mine Ccu',
    fallbackOwner: 'demone9084',
    fallbackDesc: 'Partner group that publishes Throw Trident For Animals.',
  },
  {
    id: '336287683',
    url: 'https://www.roblox.com/communities/336287683/GG-Community#!/about',
    fallbackName: 'GG Community!',
    fallbackOwner: 'demone9084',
    fallbackDesc: 'Group that publishes Guess My Snack.',
  },
];

// Games published outside the branch groups (e.g. a partner's group) that should still be listed.
const EXTRA_GAMES = [
  {
    universeId: '10615385321',
    name: '+1 Ninja Monkey Escape [W2🧑‍💻]',
    label: 'RUSHED',
    url: 'https://www.roblox.com/games/94808001424784/1-Ninja-Monkey-Escape',
  },
  {
    universeId: '9745798212',
    name: 'Push the Rock',
    label: 'RUSHED',
    url: 'https://www.roblox.com/games/139574563597312/Push-the-Rock',
  },
];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => {
  const v = Number(n) || 0, a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
  return String(Math.round(v));
};

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { Accept: 'application/json', 'User-Agent': 'RUSHED-Site-Build/1.0', ...(opts.headers || {}) },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function loadFoundersData() {
  const list = FOUNDERS.map(f => ({ ...f, userId: null, displayName: f.username, avatarUrl: null, bodyUrl: null, profileUrl: f.fallbackUrl }));
  try {
    const res = await fetchJson('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames: FOUNDERS.map(f => f.robloxUsername), excludeBannedUsers: false }),
    });
    const byName = new Map((res.data || []).map(u => [u.requestedUsername.toLowerCase(), u]));
    const ids = [];
    for (const f of list) {
      const hit = byName.get(f.robloxUsername.toLowerCase());
      if (hit) {
        f.userId = String(hit.id);
        f.displayName = hit.displayName || hit.name;
        f.profileUrl = `https://www.roblox.com/users/${hit.id}/profile`;
        ids.push(hit.id);
      }
    }
    if (ids.length) {
      const av = await fetchJson(`https://thumbnails.roblox.com/v1/users/avatar-bust?userIds=${ids.join(',')}&size=420x420&format=Png&isCircular=false`).catch(() => ({ data: [] }));
      const avMap = new Map((av.data || []).map(x => [String(x.targetId), x.imageUrl]));
      for (const f of list) {
        if (f.userId && avMap.get(f.userId)) f.avatarUrl = avMap.get(f.userId);
      }
      // Full-body avatar for the big founder cards
      const body = await fetchJson(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${ids.join(',')}&size=720x720&format=Png&isCircular=false`).catch(() => ({ data: [] }));
      const bodyMap = new Map((body.data || []).filter(x => x.state === 'Completed').map(x => [String(x.targetId), x.imageUrl]));
      for (const f of list) {
        if (f.userId && bodyMap.get(f.userId)) f.bodyUrl = bodyMap.get(f.userId);
      }
    }
  } catch (err) {
    console.warn('[build] Could not fetch founder avatars from Roblox:', err.message);
  }
  return list;
}

async function loadGames(uids, branchName, branchUrl) {
  if (!uids.length) return [];
  const [det, votes, thumbs, icons] = await Promise.all([
    fetchJson(`https://games.roblox.com/v1/games?universeIds=${uids.join(',')}`).catch(() => ({ data: [] })),
    fetchJson(`https://games.roblox.com/v1/games/votes?universeIds=${uids.join(',')}`).catch(() => ({ data: [] })),
    fetchJson(`https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds=${uids.join(',')}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false`).catch(() => ({ data: [] })),
    fetchJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${uids.join(',')}&size=256x256&format=Png&isCircular=false`).catch(() => ({ data: [] })),
  ]);
  const vMap = new Map((votes.data || []).map(v => [String(v.id), v]));
  const tMap = new Map((thumbs.data || []).map(t => [String(t.universeId), t.thumbnails?.[0]?.imageUrl || null]));
  const iMap = new Map((icons.data || []).map(i => [String(i.targetId), i.imageUrl || null]));
  return (det.data || []).map(d => {
    const uid = String(d.id);
    const v = vMap.get(uid) || {};
    const up = Number(v.upVotes) || 0, down = Number(v.downVotes) || 0;
    const likePct = up + down > 0 ? Math.round((up / (up + down)) * 100) : null;
    return {
      universeId: uid,
      placeId: String(d.rootPlaceId),
      name: d.name || 'Untitled',
      genre: d.genre_l2 || d.genre_l1 || d.genre || 'Roblox',
      playing: Number(d.playing) || 0,
      visits: Number(d.visits) || 0,
      likePct,
      thumbUrl: tMap.get(uid) || iMap.get(uid) || null,
      iconUrl: iMap.get(uid) || null,
      url: `https://www.roblox.com/games/${d.rootPlaceId}`,
      branchName,
      branchUrl,
    };
  }).sort((a, b) => b.playing - a.playing || b.visits - a.visits);
}

async function loadSupabaseSiteGames() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return [];
  try {
    const rows = await fetchJson(
      `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/site_games?select=universe_id,place_id,name,label,url,genre,thumb_url&order=created_at.desc`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    );
    return Array.isArray(rows) ? rows.map(r => ({
      universeId: String(r.universe_id),
      placeId: String(r.place_id),
      name: r.name || 'Untitled',
      label: r.label || 'RUSHED',
      url: r.url || `https://www.roblox.com/games/${r.place_id}`,
      genre: r.genre || 'Roblox',
      thumbUrl: r.thumb_url || null,
      fromSiteGames: true,
    })) : [];
  } catch (err) {
    console.warn('[build] Could not fetch dashboard site_games from Supabase:', err.message);
    return [];
  }
}

async function loadExtraGames() {
  const dbGames = await loadSupabaseSiteGames();
  const seen = new Set();
  const combined = [...EXTRA_GAMES.map(x => ({ ...x, fromSiteGames: false })), ...dbGames]
    .filter(x => x.universeId && !seen.has(String(x.universeId)) && seen.add(String(x.universeId)));
  const out = [];
  for (const x of combined) {
    try {
      const games = await loadGames([String(x.universeId)], x.label || 'RUSHED', x.url);
      if (games.length) {
        out.push(...games.map(g => ({ ...g, fromSiteGames: !!x.fromSiteGames })));
      } else {
        throw new Error('no data');
      }
    } catch (err) {
      console.warn(`[build] Could not fetch extra game ${x.universeId}:`, err.message);
      out.push({
        universeId: String(x.universeId),
        placeId: x.placeId || '',
        name: x.name || 'Untitled',
        genre: x.genre || 'Roblox',
        playing: 0,
        visits: 0,
        likePct: null,
        thumbUrl: x.thumbUrl || null,
        iconUrl: null,
        url: x.url,
        branchName: x.label || 'RUSHED',
        branchUrl: x.url,
        fromSiteGames: !!x.fromSiteGames,
      });
    }
  }
  return out;
}

// Groups come from the dashboard (Supabase site_groups). BRANCH_CONFIG is only used if that can't be reached,
// and for each group's fallback text.
async function loadBranchConfig() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return BRANCH_CONFIG;
  try {
    const rows = await fetchJson(
      `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/site_groups?select=group_id,name,owner,description,url&order=created_at.asc`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    );
    if (!Array.isArray(rows)) throw new Error('unexpected answer');
    return rows.map(r => {
      const id = String(r.group_id);
      const known = BRANCH_CONFIG.find(b => b.id === id) || {};
      const desc = (r.description || '').trim();
      return {
        id,
        url: /^https:\/\/www\.roblox\.com\//.test(r.url || '') ? r.url : `https://www.roblox.com/communities/${id}`,
        fallbackName: r.name || known.fallbackName || `Group ${id}`,
        fallbackOwner: r.owner || known.fallbackOwner || '',
        displayOwner: (r.owner || '').trim() || undefined,
        fallbackDesc: known.fallbackDesc || 'One of the RUSHED dev groups.',
        fixedDesc: desc || undefined,
      };
    });
  } catch (err) {
    console.warn('[build] Could not load site_groups, using the built-in group list:', err.message);
    return BRANCH_CONFIG;
  }
}

async function loadBranchesData() {
  const out = [];
  for (const cfg of await loadBranchConfig()) {
    const branch = {
      id: cfg.id,
      url: cfg.url,
      name: cfg.fallbackName,
      owner: cfg.fallbackOwner,
      description: cfg.fixedDesc || cfg.fallbackDesc,
      members: null,
      iconUrl: null,
      games: [],
    };
    try {
      const [g, ic, gm] = await Promise.all([
        fetchJson(`https://groups.roblox.com/v1/groups/${cfg.id}`),
        fetchJson(`https://thumbnails.roblox.com/v1/groups/icons?groupIds=${cfg.id}&size=150x150&format=Png&isCircular=false`).catch(() => ({ data: [] })),
        fetchJson(`https://games.roblox.com/v2/groups/${cfg.id}/games?accessFilter=Public&limit=50&sortOrder=Desc`).catch(() => ({ data: [] })),
      ]);
      if (g?.name) branch.name = g.name;
      if (cfg.displayOwner) branch.owner = cfg.displayOwner;
      else if (g?.owner?.username) branch.owner = g.owner.username;
      if (!cfg.fixedDesc && g?.description && g.description.trim()) branch.description = g.description.trim();
      if (typeof g?.memberCount === 'number') branch.members = g.memberCount;
      branch.iconUrl = ic?.data?.[0]?.imageUrl || null;

      branch.games = await loadGames((gm?.data || []).map(x => String(x.id)), branch.name, branch.url);
    } catch (err) {
      console.warn(`[build] Could not fetch branch ${cfg.id}:`, err.message);
    }
    out.push(branch);
  }
  return out;
}

function renderTeamHtml(founders) {
  return `<div class="fcards">
${founders.map(f => {
    const pic = f.bodyUrl || f.avatarUrl;
    return `  <article class="fcard fcard-${esc(f.color || 'red')}">
    <div class="fcard-text">
      <span class="fcard-role">${esc(f.role)}</span>
      <h3>${esc(f.username)}</h3>
      <p class="fcard-meta">Leads ${esc(f.branch)}</p>
      ${f.bio ? `<p class="fcard-bio">${esc(f.bio)}</p>` : ''}
    </div>
    ${pic ? `<img class="fcard-pose${f.bodyUrl ? '' : ' is-bust'}" src="${esc(pic)}" alt="${esc(f.username)}'s Roblox avatar" loading="lazy" decoding="async">`
          : `<span class="fcard-initial" aria-hidden="true">${esc(f.username.charAt(0).toUpperCase())}</span>`}
    <a class="fcard-go" href="${esc(f.profileUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(f.username)} on Roblox"><span aria-hidden="true">→</span></a>
  </article>`;
  }).join('\n')}
</div>`;
}

function renderGameCard(g) {
  return `<article class="bgame-card" data-universe-id="${esc(g.universeId)}"${g.fromSiteGames ? ' data-site-game="1"' : ''}>
  <a class="bgame-thumb" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">
    ${g.thumbUrl ? `<img src="${esc(g.thumbUrl)}" alt="${esc(g.name)}" loading="lazy">` : `<div class="bgame-placeholder">${esc(g.name)}</div>`}
  </a>
  <div class="bgame-body">
    <div class="bgame-top">
      <span class="bgame-branch">${esc(g.branchName)}</span>
      <span class="bgame-genre">${esc(g.genre)}</span>
    </div>
    <h3><a data-game-name href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">${esc(g.name)}</a></h3>
    <div class="bgame-stats">
      <span><b data-game-playing>${fmt(g.playing)}</b> Playing</span>
      <span><b data-game-visits>${fmt(g.visits)}</b> Visits</span>
      ${g.likePct != null ? `<span><b>${g.likePct}%</b> Likes</span>` : ''}
    </div>
    <a class="btn-outline" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">Play on Roblox</a>
  </div>
</article>`;
}

function renderBranchesHtml(branches) {
  return `<div class="branches-stack">
${branches.map(b => `  <section class="branch-card" id="branch-${esc(b.id)}" data-branch-id="${esc(b.id)}">
    <div class="branch-head">
      <div class="branch-id">
        ${b.iconUrl ? `<img class="branch-icon" src="${esc(b.iconUrl)}" alt="${esc(b.name)} logo" loading="lazy">` : `<div class="branch-icon branch-icon-fallback">${esc(b.name.charAt(0))}</div>`}
        <div>
          <span class="branch-tag">RUSHED branch · Group #${esc(b.id)}</span>
          <h2>${esc(b.name)}</h2>
          <p class="branch-desc">${esc(b.description)}</p>
        </div>
      </div>
      <div class="branch-side">
        <div class="branch-metrics">
          <span><b data-branch-members>${b.members != null ? b.members.toLocaleString() : '—'}</b> Members</span>
          <span><b>${b.games.length}</b> Public ${b.games.length === 1 ? 'Game' : 'Games'}</span>
          <span><b>@${esc(b.owner)}</b> Lead</span>
        </div>
        <a class="btn-solid" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">Open the Roblox group</a>
      </div>
    </div>
    <div class="branch-games-wrap">
      <div class="branch-subhead"><span>Public games</span><span>${b.games.length} listed on Roblox</span></div>
      ${b.games.length
        ? `<div class="bgame-grid">\n${b.games.map(renderGameCard).join('\n')}\n</div>`
        : `<p class="branch-empty">No public games in ${esc(b.name)} yet. They'll show up here once they're public on Roblox.</p>`}
    </div>
  </section>`).join('\n')}
</div>`;
}

function renderHeroBranchesHtml(branches) {
  const totalMembers = branches.reduce((s, b) => s + (b.members || 0), 0);
  const seen = new Set();
  const allGames = [...branches.flatMap(b => b.games), ...extraGames].filter(g => !seen.has(g.universeId) && seen.add(g.universeId));
  return `<div class="hero-panel">
  <div class="hero-panel-head"><span>Studio Branches</span><span data-hero-groups-summary>${branches.length} groups · ${totalMembers.toLocaleString()} members</span></div>
  <div class="hero-branch-list">
${branches.map(b => `    <a class="hero-branch-row" href="branches/#branch-${esc(b.id)}" data-branch-id="${esc(b.id)}">
      ${b.iconUrl ? `<img src="${esc(b.iconUrl)}" alt="${esc(b.name)}">` : `<span class="hb-init">${esc(b.name.charAt(0))}</span>`}
      <div><b>${esc(b.name)}</b><small data-branch-summary>${b.members != null ? `${b.members.toLocaleString()} members` : 'Roblox group'} · ${b.games.length} public ${b.games.length === 1 ? 'game' : 'games'}</small></div>
    </a>`).join('\n')}
  </div>
  <div class="hero-panel-foot">
    <span data-hero-games-summary>${allGames.length} public ${allGames.length === 1 ? 'game' : 'games'} live across branches</span>
    <a href="branches/">All branches</a>
  </div>
</div>`;
}

// Totals strip shown at the top of the home, games and branches pages.
function renderStudioStatsHtml(branches) {
  const seen = new Set();
  const games = [...branches.flatMap(b => b.games), ...extraGames].filter(g => !seen.has(g.universeId) && seen.add(g.universeId));
  const visits = games.reduce((t, g) => t + (g.visits || 0), 0);
  const playing = games.reduce((t, g) => t + (g.playing || 0), 0);
  const members = branches.reduce((t, b) => t + (b.members || 0), 0);
  const builtAt = new Date().toISOString();
  const livePayload = JSON.stringify({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    branches: branches.map(b => ({ id: b.id, members: b.members, gamesCount: b.games.length })),
    games: games.map(g => ({ universeId: g.universeId, playing: g.playing, visits: g.visits, base: !g.fromSiteGames })),
  }).replace(/</g, '\\u003c');
  const stat = (key, value, label, extra = '') => `<div class="sstat${extra}"><b data-sstat="${key}">${value}</b><span data-sstat-label="${key}">${label}</span></div>`;
  return `<div class="studio-stats" role="group" aria-label="RUSHED totals across all groups">
  ${stat('playing', `<i class="live-dot" aria-hidden="true"></i>${playing.toLocaleString('en-US')}`, 'Playing now', ' sstat-live')}
  ${stat('visits', fmt(visits), 'Total visits')}
  ${stat('members', members.toLocaleString('en-US'), 'Group members')}
  ${stat('games', games.length, `Public ${games.length === 1 ? 'game' : 'games'}`)}
  ${stat('groups', branches.length, `Roblox ${branches.length === 1 ? 'group' : 'groups'}`)}
  <p class="sstat-note">Live from Roblox · updates every 15s · <time data-updated datetime="${builtAt}">updated ${builtAt.slice(0, 16).replace('T', ' ')} UTC</time></p>
</div>
<script type="application/json" id="rushed-live-data">${livePayload}</script>`;
}

function renderAllGamesHtml(branches) {
  const seen = new Set();
  const all = [...branches.flatMap(b => b.games), ...extraGames].filter(g => !seen.has(g.universeId) && seen.add(g.universeId)).sort((a, b) => b.playing - a.playing || b.visits - a.visits);
  if (!all.length) {
    return `<div class="bgame-grid" data-all-games="1"></div>`;
  }
  return `<div class="bgame-grid" data-all-games="1">\n${all.map(renderGameCard).join('\n')}\n</div>`;
}

const [foundersData, branchesData, extraGames] = await Promise.all([loadFoundersData(), loadBranchesData(), loadExtraGames()]);

const partial = name => readFileSync(join(partialsDir, `${name}.html`), 'utf8');
const parts = {
  head: partial('head'),
  header: partial('header'),
  footer: partial('footer'),
  team: renderTeamHtml(foundersData),
  branches: renderBranchesHtml(branchesData),
  hero_branches: renderHeroBranchesHtml(branchesData),
  branch_games: renderAllGamesHtml(branchesData),
  studio_stats: renderStudioStatsHtml(branchesData),
};

const attrs = text => Object.fromEntries([...text.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const fill = (text, vars) => text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));

// The site's public address. Link previews (Discord etc.) always show this clean address for each page.
const SITE_URL = 'https://fatalquackers.github.io/rushed/';

function renderPage(html, depth, rel = 'index.html') {
  const rootPath = depth === 0 ? '' : '../'.repeat(depth);
  const pagePath = rel.split(sep).slice(0, -1).join('/');
  const base = { root: rootPath, v: VERSION, url: SITE_URL + (pagePath ? pagePath + '/' : '') };
  let out = html.replace(/<!--\s*@(header|head|footer|team|branches|hero_branches|branch_games|studio_stats)\b([^>]*?)-->/g, (m, name, rest) => {
    const a = attrs(rest);
    let piece = fill(parts[name], { ...base, ...a });
    if (name === 'header' && a.page) {
      piece = piece.replace(`data-page="${a.page}"`, `data-page="${a.page}" aria-current="page"`);
    }
    return piece;
  });
  out = fill(out, base);
  const left = out.match(/<!--\s*@\w+[^>]*|\{\{\w+\}\}/);
  if (left) throw new Error(`Unfilled marker left in page: ${left[0]}`);
  return out;
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const from = join(dir, name);
    if (from === partialsDir) continue;
    const rel = relative(src, from);
    const to = join(dist, rel);
    if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); walk(from); continue; }
    if (name.endsWith('.html')) {
      const depth = rel.split(sep).length - 1;
      writeFileSync(to, renderPage(readFileSync(from, 'utf8'), depth, rel));
    } else {
      copyFileSync(from, to);
    }
  }
}

if (existsSync(dist)) rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
walk(src);

// The dashboard talks to Supabase with the official client, copied in from node_modules.
const supabaseClient = join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
if (!existsSync(supabaseClient)) { console.error('Build failed: run npm ci first (Supabase client missing)'); process.exit(1); }
mkdirSync(join(dist, 'dashboard', 'vendor'), { recursive: true });
copyFileSync(supabaseClient, join(dist, 'dashboard', 'vendor', 'supabase.js'));

const pages = [];
(function list(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) list(p); else if (n.endsWith('.html')) pages.push(relative(dist, p));
  }
})(dist);
if (!pages.includes('index.html')) { console.error('Build failed: index.html missing'); process.exit(1); }
console.log(`Built ${pages.length} pages: ${pages.join(', ')}`);
