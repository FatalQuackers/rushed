// Public Roblox API helpers for RUSHED Discord Bot
// Supports /game, /group, /groupgames, /socials, /track, /tracked, /untrack

const ROBLOX_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'RUSHED-Scouting-Bot/1.0',
};

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { ...ROBLOX_HEADERS, ...(opts.headers || {}) },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Roblox API ${res.status}: ${txt.slice(0, 140)}`);
  }
  return res.json();
}

export function extractPlaceId(input) {
  const s = String(input || '').trim();
  const m = s.match(/^\d+$/) || s.match(/roblox\.com\/(?:[a-z-]+\/)?games\/(\d+)/i);
  return m ? (m[1] || m[0]) : null;
}

export function extractCxUniverseId(input) {
  const s = String(input || '').trim();
  const m = s.match(/creatorexchange\.io\/roblox-game\/(\d+)/i);
  return m ? m[1] : null;
}

export function creatorExchangeUrl(universeId, name) {
  const slug =
    String(name || 'game')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'game';
  return universeId
    ? `https://creatorexchange.io/roblox-game/${universeId}/${slug}`
    : `https://creatorexchange.io/search?search=${encodeURIComponent(name || '')}`;
}

export async function fetchGameArtBatch(universeIds) {
  const ids = [...new Set(universeIds.map(String).filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).join(',');
    const [iconsRes, thumbsRes] = await Promise.all([
      fetchJson(
        `https://thumbnails.roblox.com/v1/games/icons?universeIds=${chunk}&size=256x256&format=Png&isCircular=false`
      ).catch(() => ({ data: [] })),
      fetchJson(
        `https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds=${chunk}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false`
      ).catch(() => ({ data: [] })),
    ]);
    for (const row of iconsRes.data || []) {
      const uid = String(row.targetId || '');
      if (!uid || !row.imageUrl) continue;
      const cur = out.get(uid) || {};
      cur.icon_url = row.imageUrl;
      out.set(uid, cur);
    }
    for (const row of thumbsRes.data || []) {
      const uid = String(row.universeId || '');
      const img = row.thumbnails?.[0]?.imageUrl;
      if (!uid || !img) continue;
      const cur = out.get(uid) || {};
      cur.thumb_url = img;
      out.set(uid, cur);
    }
  }
  return out;
}

export function extractGroupId(input) {
  const s = String(input || '').trim();
  const m =
    s.match(/^\d+$/) ||
    s.match(/roblox\.com\/(?:[a-z-]+\/)?(?:groups|communities)\/(\d+)/i);
  return m ? (m[1] || m[0]) : null;
}

export function extractUserIdFromUrl(input) {
  const s = String(input || '').trim();
  const m = s.match(/roblox\.com\/(?:[a-z-]+\/)?users\/(\d+)/i);
  return m ? m[1] : null;
}

export function fmtNum(n) {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(a >= 1e4 ? 1 : 2)}K`;
  return String(Math.round(v));
}

export function calcEff(ccu, visits) {
  if (!visits || visits <= 0) return 0;
  return (Number(ccu) / Number(visits)) * 1000;
}

export function effVerdict(eff) {
  if (eff >= 5) return 'Exceptional hidden gem';
  if (eff >= 2) return 'Strong takeover candidate';
  if (eff >= 1) return 'Promising';
  return 'Low efficiency';
}

export function daysAgoText(iso) {
  if (!iso) return 'Unknown';
  const days = (Date.now() - new Date(iso).getTime()) / 86_400_000;
  if (days < 1) return 'Today';
  if (days < 45) return `${Math.round(days)}d ago`;
  if (days < 365) return `${Math.round(days / 30)} mo ago`;
  return `${(days / 365).toFixed(1)} yr ago`;
}

export async function placeToUniverse(placeId) {
  const data = await fetchJson(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`);
  return data?.universeId ? String(data.universeId) : null;
}

export async function getGamesByUniverses(universeIds) {
  const ids = [...new Set(universeIds.map(String).filter(Boolean))];
  if (!ids.length) return [];
  const results = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).join(',');
    const [details, votes, icons] = await Promise.all([
      fetchJson(`https://games.roblox.com/v1/games?universeIds=${chunk}`).catch(() => ({ data: [] })),
      fetchJson(`https://games.roblox.com/v1/games/votes?universeIds=${chunk}`).catch(() => ({ data: [] })),
      fetchJson(
        `https://thumbnails.roblox.com/v1/games/icons?universeIds=${chunk}&size=256x256&format=Png&isCircular=false`
      ).catch(() => ({ data: [] })),
    ]);
    const voteMap = new Map((votes.data || []).map(v => [String(v.id), v]));
    const iconMap = new Map((icons.data || []).map(t => [String(t.targetId), t.imageUrl]));
    for (const g of details.data || []) {
      const uid = String(g.id);
      const v = voteMap.get(uid) || {};
      const up = Number(v.upVotes) || 0;
      const down = Number(v.downVotes) || 0;
      const likePct = up + down > 0 ? Math.round((up / (up + down)) * 100) : null;
      results.push({
        universeId: uid,
        placeId: String(g.rootPlaceId),
        name: g.name || 'Untitled',
        description: g.description || '',
        creatorName: g.creator?.name || 'Unknown',
        creatorType: g.creator?.type || 'User',
        creatorId: g.creator?.id ? String(g.creator.id) : null,
        genre: g.genre_l2 || g.genre_l1 || g.genre || 'Other',
        ccu: Number(g.playing) || 0,
        visits: Number(g.visits) || 0,
        favorites: Number(g.favoritedCount) || 0,
        maxPlayers: Number(g.maxPlayers) || 0,
        upVotes: up,
        downVotes: down,
        likePct,
        created: g.created || null,
        updated: g.updated || null,
        iconUrl: iconMap.get(uid) || null,
        url: `https://www.roblox.com/games/${g.rootPlaceId}`,
      });
    }
  }
  return results;
}

export async function getGameByInput(input) {
  const cxUid = extractCxUniverseId(input);
  let universeId = cxUid;
  if (!universeId) {
    const placeId = extractPlaceId(input);
    if (!placeId) throw new Error('Paste a valid Roblox game link, Creator Exchange link, or numeric Place ID.');
    universeId = await placeToUniverse(placeId);
    if (!universeId) throw new Error(`Could not find a Roblox game for Place ID \`${placeId}\`.`);
  }
  const list = await getGamesByUniverses([universeId]);
  if (!list.length) throw new Error('Roblox returned no details for that game.');
  return list[0];
}

export async function getGroupInfo(input) {
  const groupId = extractGroupId(input);
  if (!groupId) throw new Error('Paste a valid Roblox group link or numeric Group ID.');
  const [group, iconRes] = await Promise.all([
    fetchJson(`https://groups.roblox.com/v1/groups/${groupId}`),
    fetchJson(
      `https://thumbnails.roblox.com/v1/groups/icons?groupIds=${groupId}&size=150x150&format=Png&isCircular=false`
    ).catch(() => ({ data: [] })),
  ]);
  if (!group || !group.id) throw new Error(`Could not find Roblox group \`${groupId}\`.`);
  return {
    id: String(group.id),
    name: group.name,
    description: group.description || '',
    owner: group.owner
      ? {
          id: String(group.owner.userId),
          username: group.owner.username,
          displayName: group.owner.displayName,
        }
      : null,
    memberCount: Number(group.memberCount) || 0,
    publicEntryAllowed: !!group.publicEntryAllowed,
    hasVerifiedBadge: !!group.hasVerifiedBadge,
    shout: group.shout?.body || null,
    iconUrl: iconRes?.data?.[0]?.imageUrl || null,
    url: `https://www.roblox.com/groups/${group.id}`,
  };
}

export async function getGroupGames(input) {
  const group = await getGroupInfo(input);
  const raw = await fetchJson(
    `https://games.roblox.com/v2/groups/${group.id}/games?accessFilter=Public&limit=50&sortOrder=Desc`
  );
  const universeIds = (raw.data || []).map(g => String(g.id));
  const games = universeIds.length ? await getGamesByUniverses(universeIds) : [];
  games.sort((a, b) => b.ccu - a.ccu || b.visits - a.visits);
  return { group, games };
}

export function extractLinksFromText(text) {
  const s = String(text || '');
  const found = [];
  const add = (label, value) => {
    if (!found.some(x => x.value.toLowerCase() === value.toLowerCase())) {
      found.push({ label, value });
    }
  };
  for (const m of s.matchAll(/https?:\/\/(?:www\.)?(?:discord\.gg|discord\.com\/invite)\/([A-Za-z0-9-]+)/gi)) {
    add('Discord', `https://discord.gg/${m[1]}`);
  }
  for (const m of s.matchAll(/(?<![/\w])discord\.gg\/([A-Za-z0-9-]+)/gi)) {
    add('Discord', `https://discord.gg/${m[1]}`);
  }
  for (const m of s.matchAll(/https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,30})/gi)) {
    add('X / Twitter', `https://x.com/${m[1]}`);
  }
  for (const m of s.matchAll(/https?:\/\/(?:www\.)?(?:youtube\.com\/[^\s)\]]+|youtu\.be\/[^\s)\]]+)/gi)) {
    add('YouTube', m[0]);
  }
  for (const m of s.matchAll(/https?:\/\/(?:www\.)?twitch\.tv\/([A-Za-z0-9_]+)/gi)) {
    add('Twitch', `https://twitch.tv/${m[1]}`);
  }
  for (const m of s.matchAll(/https?:\/\/(?:www\.)?guilded\.gg\/[^\s)\]]+/gi)) {
    add('Guilded', m[0]);
  }
  // Common bio patterns like "dc: username" or "discord: username" or "twt: @handle"
  for (const m of s.matchAll(/(?:discord|dc|dizzy)\s*[:\-|]\s*@?([a-z0-9._]{2,32})/gi)) {
    if (!/^(gg|com|invite|server)$/i.test(m[1])) add('Discord tag (bio)', `@${m[1]}`);
  }
  for (const m of s.matchAll(/(?:twitter|twt|x)\s*[:\-|]\s*@?([A-Za-z0-9_]{2,20})/gi)) {
    add('X / Twitter (bio)', `https://x.com/${m[1]}`);
  }
  return found;
}

export async function getUserSocials(input) {
  const q = String(input || '').trim();
  let userId = extractUserIdFromUrl(q) || (/^\d+$/.test(q) ? q : null);

  if (!userId) {
    // Allow pasting a Roblox game URL — resolve its creator automatically!
    const maybePlace = extractPlaceId(q);
    if (maybePlace && /roblox\.com/i.test(q)) {
      const game = await getGameByInput(q);
      if (game.creatorType === 'User' && game.creatorId) {
        userId = game.creatorId;
      } else if (game.creatorType === 'Group' && game.creatorId) {
        const grp = await getGroupInfo(game.creatorId);
        if (grp.owner?.id) userId = grp.owner.id;
      }
    }
  }

  if (!userId) {
    const cleanUsername = q.replace(/^@/, '');
    const lookup = await fetchJson('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames: [cleanUsername], excludeBannedUsers: false }),
    });
    const hit = lookup?.data?.[0];
    if (!hit) throw new Error(`No Roblox user found for \`${cleanUsername}\`.`);
    userId = String(hit.id);
  }

  const [profile, avatarRes, groupsRes, promoRes] = await Promise.all([
    fetchJson(`https://users.roblox.com/v1/users/${userId}`),
    fetchJson(
      `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=150x150&format=Png&isCircular=true`
    ).catch(() => ({ data: [] })),
    fetchJson(`https://groups.roblox.com/v1/users/${userId}/groups/roles`).catch(() => ({ data: [] })),
    fetchJson(`https://accountinformation.roblox.com/v1/users/${userId}/promotion-channels`).catch(() => null),
  ]);

  const links = extractLinksFromText(profile.description || '');
  if (promoRes && typeof promoRes === 'object') {
    const channels = [
      ['X / Twitter', promoRes.twitter],
      ['YouTube', promoRes.youtube],
      ['Twitch', promoRes.twitch],
      ['Guilded', promoRes.guilded],
      ['Facebook', promoRes.facebook],
    ];
    for (const [label, val] of channels) {
      if (val && typeof val === 'string' && val.trim()) {
        const url = /^https?:\/\//i.test(val) ? val.trim() : val.trim();
        if (!links.some(x => x.value.toLowerCase() === url.toLowerCase())) {
          links.unshift({ label, value: url });
        }
      }
    }
  }

  const ownedGroups = (groupsRes?.data || [])
    .filter(x => x.role?.rank === 255)
    .map(x => ({ id: String(x.group.id), name: x.group.name, members: x.group.memberCount || 0 }))
    .sort((a, b) => b.members - a.members)
    .slice(0, 6);

  return {
    id: String(profile.id),
    username: profile.name,
    displayName: profile.displayName,
    description: profile.description || '',
    created: profile.created || null,
    isBanned: !!profile.isBanned,
    hasVerifiedBadge: !!profile.hasVerifiedBadge,
    avatarUrl: avatarRes?.data?.[0]?.imageUrl || null,
    url: `https://www.roblox.com/users/${profile.id}/profile`,
    links,
    ownedGroups,
  };
}
