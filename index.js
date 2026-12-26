// RUSHED Discord Bot — Dashboard Role Sync + Roblox Scouting Commands
import 'dotenv/config';
import { config as loadEnv } from 'dotenv';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';
import { createClient } from '@supabase/supabase-js';
import {
  calcEff,
  creatorExchangeUrl,
  daysAgoText,
  effVerdict,
  extractLinksFromText,
  extractPlaceId,
  fetchGameArtBatch,
  fmtNum,
  getGameByInput,
  getGamesByUniverses,
  getGroupGames,
  getGroupInfo,
  getUserSocials,
} from './roblox.js';
import {
  checkInactiveTickets,
  handleTicketInteraction,
  handleTicketMessage,
  processDashboardTicketActions,
  syncAllOpenTicketsToSupabase,
  ticketCommands,
} from './tickets.js';
import { formCommands, handleFormInteraction, processPendingFormWork } from './forms.js';
import { handleWelcomeInteraction, handleWelcomeMember, welcomeCommands } from './welcome.js';
import { processBotMessages } from './messenger.js';
import { sendAcademyReminders } from './reminders.js';
import { attachSoulforge, soulforgeCommands } from './soulforge/attach.js';

// Also load bot/.env when launched from the repository root (e.g. Bot-Hosting.net)
const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__dirname, '.env') });

const clean = v => String(v || '').trim().replace(/^["']|["']$/g, '').trim();

const DISCORD_TOKEN = clean(
  process.env.DISCORD_BOT_TOKEN ||
  process.env.DISCORD_TOKEN ||
  process.env.BOT_TOKEN ||
  process.env.TOKEN
);
const SUPABASE_URL = clean(
  process.env.SUPABASE_URL || 'https://ddaxsaaqljibhhatyhpz.supabase.co'
);
const SUPABASE_SERVICE_KEY = clean(
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY
);
const DEFAULT_GUILD_ID = clean(
  process.env.DISCORD_GUILD_ID || '1573726328954294395'
);
// One-bot mode: the game server's ID. The RUSHED bot runs the voice channel features there itself.
const GAME_GUILD_ID = clean(process.env.GAME_GUILD_ID);
const DASHBOARD_URL = clean(
  process.env.DASHBOARD_URL || 'https://fatalquackers.github.io/rushed/dashboard/'
);

if (!DISCORD_TOKEN) {
  console.error('[RUSHED Bot] Missing DISCORD_BOT_TOKEN environment variable.');
  process.exit(1);
}
if (!SUPABASE_SERVICE_KEY) {
  console.error(
    '[RUSHED Bot] Missing SUPABASE_SERVICE_ROLE_KEY environment variable (Supabase → Project Settings → API → service_role / secret key).'
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ROLE_ORDER = [
  'founder',
  'co_founder',
  'management',
  'scout_lead',
  'scout',
  'learning',
];
const ROLE_LABELS = {
  founder: 'Founder',
  co_founder: 'Co-Founder',
  management: 'Management',
  scout_lead: 'Scout Lead',
  scout: 'Scout',
  learning: 'Learning',
};

// Optional env role-ID overrides (merged with Dashboard → Settings role map)
const ENV_ROLE_MAP = {
  founder: (process.env.ROLE_FOUNDER_ID || '').trim(),
  co_founder: (process.env.ROLE_CO_FOUNDER_ID || '').trim(),
  management: (process.env.ROLE_MANAGEMENT_ID || '').trim(),
  scout_lead: (process.env.ROLE_SCOUT_LEAD_ID || '').trim(),
  scout: (process.env.ROLE_SCOUT_ID || '').trim(),
  learning: (process.env.ROLE_LEARNING_ID || '').trim(),
};

// Fallback name matching when Role IDs aren't explicitly set in Dashboard → Settings
const NAME_MATCHERS = {
  founder: n => /\bfounder\b/.test(n) && !/\bco\s*founder\b/.test(n),
  co_founder: n => /\bco\s*founder\b|\bcofounder\b/.test(n),
  management: n => /\bmanagement\b|\bmanager\b/.test(n),
  scout_lead: n => /\bscout\s*lead\b|\blead\s*scout\b|\bhead\s*scout\b/.test(n),
  scout: n => /\bscout\b|\bscouts\b/.test(n) && !/\btrial\b|\blearning\b|\blead\b/.test(n),
  learning: n => /\blearning\b|\blearner\b|\btrainee\b|\btrial\b/.test(n),
};

const normalizeName = name =>
  String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

let cachedSettings = null;
let settingsFetchedAt = 0;

async function getSettings(force = false) {
  if (!force && cachedSettings && Date.now() - settingsFetchedAt < 30_000) {
    return cachedSettings;
  }
  const { data, error } = await supabase
    .from('app_settings')
    .select('discord_guild_id,discord_role_map,discord_auto_approve,discord_auto_pause')
    .eq('id', true)
    .maybeSingle();
  if (error) {
    console.warn('[RUSHED Bot] Could not read app_settings:', error.message);
  }
  cachedSettings = {
    guildId: (data && data.discord_guild_id) || DEFAULT_GUILD_ID,
    roleMap: { ...(data?.discord_role_map || {}) },
    autoApprove: data ? data.discord_auto_approve !== false : true,
    autoPause: data ? data.discord_auto_pause !== false : true,
  };
  for (const k of ROLE_ORDER) {
    if (!cachedSettings.roleMap[k] && ENV_ROLE_MAP[k]) {
      cachedSettings.roleMap[k] = ENV_ROLE_MAP[k];
    }
  }
  settingsFetchedAt = Date.now();
  return cachedSettings;
}

function resolveDashboardRole(member, roleMap) {
  if (!member || !member.roles) return null;
  const roles = [...member.roles.cache.values()];
  for (const dashRole of ROLE_ORDER) {
    const configuredId = String(roleMap?.[dashRole] || '').trim();
    if (configuredId) {
      const hit = roles.find(r => r.id === configuredId);
      if (hit) return { role: dashRole, discordRoleName: hit.name };
    } else {
      const matchFn = NAME_MATCHERS[dashRole];
      const hit = roles.find(r => matchFn(normalizeName(r.name)));
      if (hit) return { role: dashRole, discordRoleName: hit.name };
    }
  }
  return null;
}

function findDiscordRoleForDashboard(guild, dashRole, roleMap) {
  const roles = [...guild.roles.cache.values()];
  const configuredId = String(roleMap?.[dashRole] || '').trim();
  if (configuredId) return roles.find(r => r.id === configuredId) || null;
  const matchFn = NAME_MATCHERS[dashRole];
  return matchFn ? roles.find(r => matchFn(normalizeName(r.name))) || null : null;
}

// Track recent bot-driven Discord role edits so guildMemberUpdate doesn't echo back
const recentDiscordWrites = new Map();

async function pushRoleToDiscord(profile) {
  if (!profile || !profile.discord_id || profile.status !== 'approved') return;
  const settings = await getSettings();
  const guild = await fetchGuild(settings.guildId);
  if (!guild) return;
  let member;
  try {
    member = await guild.members.fetch({ user: profile.discord_id, force: true });
  } catch {
    return;
  }
  const targetDiscordRole = findDiscordRoleForDashboard(guild, profile.role, settings.roleMap);
  if (!targetDiscordRole) {
    console.warn(`[RUSHED Bot] No Discord role found matching dashboard role "${profile.role}".`);
    return;
  }
  const allMappedIds = new Set(
    ROLE_ORDER.map(k => findDiscordRoleForDashboard(guild, k, settings.roleMap)?.id).filter(Boolean)
  );
  const toRemove = [...member.roles.cache.keys()].filter(
    id => allMappedIds.has(id) && id !== targetDiscordRole.id
  );
  const needsAdd = !member.roles.cache.has(targetDiscordRole.id);
  if (!needsAdd && !toRemove.length) return;

  try {
    recentDiscordWrites.set(profile.discord_id, Date.now());
    if (needsAdd) await member.roles.add(targetDiscordRole, 'Synced from RUSHED Dashboard');
    for (const rid of toRemove) {
      await member.roles.remove(rid, 'Updated role from RUSHED Dashboard');
    }
    await supabase
      .from('profiles')
      .update({
        discord_synced_at: new Date().toISOString(),
        discord_sync_note: `Synced both ways (@${targetDiscordRole.name}).`,
      })
      .eq('id', profile.id);
    console.log(
      `[RUSHED Bot] Website → Discord role updated for ${member.user.tag}: @${targetDiscordRole.name}`
    );
  } catch (err) {
    console.warn(
      `[RUSHED Bot] Could not update Discord role for ${member.user.tag} (check bot has Manage Roles and is above target role):`,
      err.message
    );
  }
}

async function fetchGuild(guildId) {
  let guild = client.guilds.cache.get(guildId);
  if (!guild) {
    try {
      guild = await client.guilds.fetch(guildId);
    } catch (err) {
      console.error(`[RUSHED Bot] Cannot access server ${guildId}:`, err.message);
      return null;
    }
  }
  return guild;
}

async function syncProfile(profile, guildOverride = null, settingsOverride = null) {
  if (!profile || !profile.discord_id) return { ok: false, reason: 'no_discord_id' };
  const settings = settingsOverride || (await getSettings());
  const guild = guildOverride || (await fetchGuild(settings.guildId));
  if (!guild) return { ok: false, reason: 'guild_unreachable' };

  let member = null;
  try {
    member = await guild.members.fetch({ user: profile.discord_id, force: true });
  } catch (err) {
    // 10007 = Unknown Member (not in server)
    if (err?.code !== 10007) {
      console.warn(`[RUSHED Bot] Failed fetching member ${profile.discord_id}:`, err.message);
    }
  }

  const nowIso = new Date().toISOString();
  const patch = { discord_synced_at: nowIso };
  let activityText = null;

  if (member) {
    patch.discord = member.user.username.slice(0, 40);
    patch.discord_avatar = member.user.displayAvatarURL({ size: 128 });
    const match = resolveDashboardRole(member, settings.roleMap);

    if (match) {
      const targetRole = profile.role === 'founder' ? 'founder' : match.role;
      patch.discord_sync_note = `Synced from RUSHED Discord (@${match.discordRoleName}).`;

      if (profile.role !== targetRole) {
        patch.role = targetRole;
        activityText = `synced role to ${ROLE_LABELS[targetRole]} via Discord (@${match.discordRoleName})`;
      }
      if (settings.autoApprove && (profile.status === 'pending' || profile.status === 'suspended')) {
        patch.status = 'approved';
        patch.approved_at = profile.approved_at || nowIso;
        activityText = `verified automatically as ${ROLE_LABELS[targetRole]} via Discord (@${match.discordRoleName})`;
      }
    } else {
      patch.discord_sync_note =
        'No dashboard role found in the RUSHED Discord server (need Learning, Scout, or higher).';
      if (settings.autoPause && profile.status === 'approved' && profile.role !== 'founder') {
        patch.status = 'suspended';
        activityText = 'paused automatically (no RUSHED Discord role)';
      }
    }
  } else {
    patch.discord_sync_note = 'Not currently in the RUSHED Discord server.';
    if (settings.autoPause && profile.status === 'approved' && profile.role !== 'founder') {
      patch.status = 'suspended';
      activityText = 'paused automatically (left RUSHED Discord server)';
    }
  }

  const { error } = await supabase.from('profiles').update(patch).eq('id', profile.id);
  if (error) {
    console.error(`[RUSHED Bot] Failed updating profile ${profile.id}:`, error.message);
    return { ok: false, reason: error.message };
  }
  if (activityText) {
    await supabase.from('activity').insert({ who: profile.id, text: activityText });
  }
  return {
    ok: true,
    role: patch.role || profile.role,
    status: patch.status || profile.status,
    note: patch.discord_sync_note,
  };
}

async function syncByDiscordId(discordId) {
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('id,username,discord,discord_id,role,status,approved_at')
    .eq('discord_id', discordId)
    .maybeSingle();
  if (error || !profile) return null;
  return syncProfile(profile);
}

async function syncPendingRequests() {
  const { data, error } = await supabase
    .from('profiles')
    .select('id,username,discord,discord_id,role,status,approved_at,discord_synced_at,discord_sync_requested_at')
    .not('discord_id', 'is', null)
    .not('discord_sync_requested_at', 'is', null)
    .limit(50);
  if (error || !data?.length) return;
  const due = data.filter(
    p => !p.discord_synced_at || new Date(p.discord_sync_requested_at) > new Date(p.discord_synced_at)
  );
  if (!due.length) return;
  const settings = await getSettings();
  const guild = await fetchGuild(settings.guildId);
  if (!guild) return;
  for (const p of due) {
    await syncProfile(p, guild, settings);
  }
}

async function syncAllLinkedProfiles() {
  const settings = await getSettings(true);
  const guild = await fetchGuild(settings.guildId);
  if (!guild) return { total: 0, synced: 0 };
  const { data, error } = await supabase
    .from('profiles')
    .select('id,username,discord,discord_id,role,status,approved_at')
    .not('discord_id', 'is', null);
  if (error || !data) {
    console.error('[RUSHED Bot] Failed loading profiles for full sync:', error?.message);
    return { total: 0, synced: 0 };
  }
  let synced = 0;
  for (const p of data) {
    const res = await syncProfile(p, guild, settings);
    if (res.ok) synced++;
  }
  console.log(`[RUSHED Bot] Full sync complete: ${synced}/${data.length} linked accounts checked.`);
  return { total: data.length, synced };
}

async function sendHeartbeat() {
  const { error } = await supabase
    .from('app_settings')
    .update({ bot_last_seen: new Date().toISOString() })
    .eq('id', true);
  if (error) console.warn('[RUSHED Bot] Heartbeat failed:', error.message);
}

// Backfills Roblox square game logos (icon_url) and 16:9 thumbnails (thumb_url) into Supabase
let artSyncRunning = false;
async function syncMissingRobloxArt() {
  if (artSyncRunning) return;
  artSyncRunning = true;
  let totalUpdated = 0;
  try {
    for (let page = 0; page < 20; page++) {
      const { data, error } = await supabase
        .from('roblox_games')
        .select('universe_id,icon_url,thumb_url')
        .or('icon_url.is.null,thumb_url.is.null')
        .not('last_synced', 'is', null)
        .order('playing', { ascending: false })
        .limit(100);
      if (error) {
        if (!/column .* does not exist/i.test(error.message)) {
          console.warn('[RUSHED Bot] Art sync query failed:', error.message);
        }
        break;
      }
      if (!data?.length) break;
      const artMap = await fetchGameArtBatch(data.map(r => r.universe_id));
      const updates = data.map(row => {
        const uid = String(row.universe_id);
        const found = artMap.get(uid) || {};
        const icon = found.icon_url || row.icon_url || found.thumb_url || '';
        const thumb = found.thumb_url || row.thumb_url || found.icon_url || '';
        return { uid: row.universe_id, patch: { icon_url: icon, thumb_url: thumb } };
      });
      for (let i = 0; i < updates.length; i += 10) {
        const slice = updates.slice(i, i + 10);
        const res = await Promise.all(
          slice.map(u => supabase.from('roblox_games').update(u.patch).eq('universe_id', u.uid))
        );
        totalUpdated += res.filter(r => !r.error).length;
      }
      if (data.length < 100) break;
      await new Promise(r => setTimeout(r, 250));
    }
    if (totalUpdated) {
      console.log(`[RUSHED Bot] Synced Roblox logos & thumbnails for ${totalUpdated} Auto-Finder games.`);
    }
  } finally {
    artSyncRunning = false;
  }
}

// ---------- Tracked Roblox games store (local JSON, ignored by git) ----------
const TRACK_FILE = join(__dirname, 'tracked-games.json');

function loadTracked() {
  try {
    if (!existsSync(TRACK_FILE)) return [];
    const parsed = JSON.parse(readFileSync(TRACK_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveTracked(list) {
  try {
    writeFileSync(TRACK_FILE, JSON.stringify(list, null, 2));
  } catch (err) {
    console.warn('[RUSHED Bot] Could not save tracked-games.json:', err.message);
  }
}

async function pollTrackedGames() {
  const list = loadTracked();
  if (!list.length) return;
  try {
    const fresh = await getGamesByUniverses(list.map(t => t.universeId));
    const byUid = new Map(fresh.map(g => [g.universeId, g]));
    let changed = false;

    for (const item of list) {
      const g = byUid.get(item.universeId);
      if (!g) continue;
      const alerts = [];

      if (item.lastUpdated && g.updated && g.updated !== item.lastUpdated) {
        alerts.push(`Game was updated on Roblox (${daysAgoText(g.updated)}).`);
      }
      const prevCcu = Number(item.lastCcu) || 0;
      const diff = g.ccu - prevCcu;
      if (prevCcu >= 20 && Math.abs(diff) >= 25 && Math.abs(diff) / prevCcu >= 0.25) {
        const pct = Math.round((diff / prevCcu) * 100);
        alerts.push(
          diff > 0
            ? `CCU jumped **+${pct}%** (${fmtNum(prevCcu)} → **${fmtNum(g.ccu)}**)`
            : `CCU dropped **${pct}%** (${fmtNum(prevCcu)} → **${fmtNum(g.ccu)}**)`
        );
      } else if (g.ccu > (Number(item.peakCcu) || 0) && g.ccu - (Number(item.peakCcu) || 0) >= 50) {
        alerts.push(`New tracked peak CCU: **${fmtNum(g.ccu)}**!`);
      }

      if (alerts.length && item.channelId) {
        try {
          const ch = await client.channels.fetch(item.channelId);
          if (ch && ch.isTextBased()) {
            const eff = calcEff(g.ccu, g.visits);
            const emb = new EmbedBuilder()
              .setColor(diff >= 0 ? 0x2fb46c : 0xf34b3f)
              .setTitle(`Tracked Update · ${g.name}`)
              .setURL(g.url)
              .setDescription(alerts.join('\n'))
              .addFields(
                { name: 'CCU', value: fmtNum(g.ccu), inline: true },
                { name: 'Visits', value: fmtNum(g.visits), inline: true },
                { name: 'Efficiency', value: eff.toFixed(2), inline: true }
              )
              .setFooter({ text: 'RUSHED Game Tracker' })
              .setTimestamp();
            if (g.iconUrl) emb.setThumbnail(g.iconUrl);
            await ch.send({ embeds: [emb] });
          }
        } catch (err) {
          console.warn(`[RUSHED Bot] Could not post tracker alert to ${item.channelId}:`, err.message);
        }
      }

      item.name = g.name;
      item.lastCcu = g.ccu;
      item.lastVisits = g.visits;
      item.peakCcu = Math.max(Number(item.peakCcu) || 0, g.ccu);
      item.lastUpdated = g.updated || item.lastUpdated;
      item.lastCheckedAt = new Date().toISOString();
      changed = true;
    }

    if (changed) saveTracked(list);
  } catch (err) {
    console.warn('[RUSHED Bot] Tracked games poll failed:', err.message);
  }
}

// ---------- Slash commands ----------
const commands = [
  // Dashboard role-sync commands
  new SlashCommandBuilder()
    .setName('link')
    .setDescription('Link your Discord account to your RUSHED Scouting Dashboard account')
    .addStringOption(opt =>
      opt
        .setName('code')
        .setDescription('The RSH-XXXXXX code from the dashboard')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('sync')
    .setDescription('Sync your RUSHED Discord server role to the Scouting Dashboard'),
  new SlashCommandBuilder()
    .setName('dashboard')
    .setDescription('Check your RUSHED Scouting Dashboard status and get the link'),
  new SlashCommandBuilder()
    .setName('sync-all')
    .setDescription('Sync every linked member in the RUSHED Discord server (Staff/Admin)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

  // Roblox scouting commands
  new SlashCommandBuilder()
    .setName('game')
    .setDescription('Get Roblox game information.')
    .addStringOption(opt =>
      opt.setName('game').setDescription('Roblox game link or Place ID').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('group')
    .setDescription('Get Roblox group information.')
    .addStringOption(opt =>
      opt.setName('group').setDescription('Roblox group link or Group ID').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('groupgames')
    .setDescription('Find public games owned by a Roblox group.')
    .addStringOption(opt =>
      opt.setName('group').setDescription('Roblox group link or Group ID').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('socials')
    .setDescription('Find public links on a Roblox profile.')
    .addStringOption(opt =>
      opt
        .setName('user')
        .setDescription('Roblox username, User ID, profile link, or game link')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('track')
    .setDescription('Start tracking a Roblox game.')
    .addStringOption(opt =>
      opt.setName('game').setDescription('Roblox game link or Place ID').setRequired(true)
    )
    .addChannelOption(opt =>
      opt.setName('channel').setDescription('Channel for CCU/update alerts (defaults to here)')
    ),
  new SlashCommandBuilder()
    .setName('tracked')
    .setDescription('View tracked games.'),
  new SlashCommandBuilder()
    .setName('untrack')
    .setDescription('Stop tracking a Roblox game.')
    .addStringOption(opt =>
      opt.setName('game').setDescription('Roblox game link, Place ID, or game name').setRequired(true)
    ),
].map(c => c.toJSON()).concat(ticketCommands, formCommands, welcomeCommands);

async function registerCommands(guildId) {
  try {
    const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
    const body = guildId === GAME_GUILD_ID ? [...commands, ...soulforgeCommands] : commands;
    await rest.put(Routes.applicationGuildCommands(client.user.id, guildId), { body });
    console.log(`[RUSHED Bot] Registered ${body.length} slash commands on server ${guildId}.`);
  } catch (err) {
    console.error(`[RUSHED Bot] Failed registering slash commands on ${guildId}:`, err.message);
  }
}

async function registerCommandsEverywhere(primaryGuildId) {
  const guildIds = new Set([...client.guilds.cache.keys()]);
  if (primaryGuildId) guildIds.add(primaryGuildId);
  for (const gid of guildIds) {
    await registerCommands(gid);
  }
}

// ---------- Discord client (auto-fallback if Message Content Intent isn't toggled on yet) ----------
let client = null;
let ticketQueueBusy = false;
let formQueueBusy = false;
let botMsgQueueBusy = false;

async function runDashboardTicketQueue() {
  if (!client || ticketQueueBusy) return;
  ticketQueueBusy = true;
  try {
    await processDashboardTicketActions(client, supabase, {
      pushRoleToDiscord,
      dashboardUrl: DASHBOARD_URL,
    });
  } catch (err) {
    console.warn('[RUSHED Bot] Dashboard ticket queue error:', err.message);
  } finally {
    ticketQueueBusy = false;
  }
}

async function runDashboardFormQueue() {
  if (!client || formQueueBusy) return;
  formQueueBusy = true;
  try {
    const settings = await getSettings();
    await processPendingFormWork(client, supabase, settings.guildId || DEFAULT_GUILD_ID);
  } catch (err) {
    console.warn('[RUSHED Bot] Dashboard form queue error:', err.message);
  } finally {
    formQueueBusy = false;
  }
}

async function runBotMessengerQueue() {
  if (!client || botMsgQueueBusy) return;
  botMsgQueueBusy = true;
  try {
    await processBotMessages(client, supabase, {
      getSettings,
      findDiscordRoleForDashboard,
      fetchGuild,
    });
  } catch (err) {
    console.warn('[RUSHED Bot] Bot Messenger queue error:', err.message);
  } finally {
    botMsgQueueBusy = false;
  }
}

async function runAcademyReminders() {
  if (!client || reminderBusy) return;
  reminderBusy = true;
  try {
    const sent = await sendAcademyReminders(client, supabase);
    if (sent) console.log(`[RUSHED Bot] Sent ${sent} academy reminder(s)`);
  } catch (err) {
    console.warn('[RUSHED Bot] Academy reminder error:', err.message);
  } finally {
    reminderBusy = false;
  }
}
let reminderBusy = false;

function attachClientEvents(c) {
  c.once('clientReady', async () => {
    console.log(`[RUSHED Bot] Logged in as ${c.user.tag} across ${c.guilds.cache.size} server(s)`);
    const settings = await getSettings(true);
    await registerCommandsEverywhere(settings.guildId);
    await sendHeartbeat();
    await syncAllLinkedProfiles();
    await syncMissingRobloxArt();
    await syncAllOpenTicketsToSupabase(c, supabase);
    await runDashboardTicketQueue();
    await runDashboardFormQueue();
    await runBotMessengerQueue();

    // Academy reminders: check hourly; each learner gets at most one every 2 days
    setTimeout(runAcademyReminders, 60_000);
    setInterval(runAcademyReminders, 60 * 60_000);

    // Keep heartbeat fresh so Dashboard shows "Bot online"
    setInterval(sendHeartbeat, 60_000);
    // Fast poll for new sign-ins / manual "Sync role now" button clicks
    setInterval(syncPendingRequests, 10_000);
    // Fast poll for Dashboard → Discord ticket replies/actions, custom forms & Founder Bot Messenger
    setInterval(runDashboardTicketQueue, 6_000);
    setInterval(runDashboardFormQueue, 6_000);
    setInterval(runBotMessengerQueue, 5_000);
    // Periodic full safety sync every 15 minutes
    setInterval(syncAllLinkedProfiles, 15 * 60_000);
    // Backfill Roblox game logos & thumbnails every 5 minutes
    setInterval(syncMissingRobloxArt, 5 * 60_000);
    // Poll tracked Roblox games every 10 minutes
    setInterval(pollTrackedGames, 10 * 60_000);
    // Check 24h ticket inactivity auto-close SLA every 15 minutes
    setInterval(() => checkInactiveTickets(c, supabase), 15 * 60_000);

    // Instant Supabase Realtime listener (Sync button + Website → Discord roles + Tickets + Forms)
    supabase
      .channel('rushed-live-bridge')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, async payload => {
        const row = payload.new;
        const old = payload.old || {};
        if (!row || !row.discord_id) return;
        // Website owner promoted/changed role → push new role to Discord!
        if (
          payload.eventType === 'UPDATE' &&
          old.role &&
          row.role !== old.role &&
          row.status === 'approved' &&
          row.discord_synced_at === old.discord_synced_at
        ) {
          console.log(`[RUSHED Bot] Website role change detected for ${row.username}: ${old.role} → ${row.role}`);
          await pushRoleToDiscord(row);
          return;
        }
        if (
          row.discord_sync_requested_at &&
          (!row.discord_synced_at ||
            new Date(row.discord_sync_requested_at) > new Date(row.discord_synced_at))
        ) {
          console.log(`[RUSHED Bot] Instant sync triggered for ${row.username} (${row.discord_id})`);
          await syncProfile(row);
        }
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'discord_ticket_actions' }, () => {
        runDashboardTicketQueue();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'discord_forms' }, () => {
        runDashboardFormQueue();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'discord_form_submissions' }, () => {
        runDashboardFormQueue();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'discord_bot_messages' }, () => {
        runBotMessengerQueue();
      })
      .subscribe(status => {
        console.log(`[RUSHED Bot] Supabase Realtime status: ${status}`);
      });
  });

  // Live role changes in the RUSHED server → update dashboard immediately
  c.on('guildMemberUpdate', async (oldMember, newMember) => {
    const settings = await getSettings();
    if (newMember.guild.id !== settings.guildId) return;
    const lastBotWrite = recentDiscordWrites.get(newMember.id);
    if (lastBotWrite && Date.now() - lastBotWrite < 6000) return;
    const oldIds = [...oldMember.roles.cache.keys()].sort().join(',');
    const newIds = [...newMember.roles.cache.keys()].sort().join(',');
    if (oldIds === newIds) return;
    const res = await syncByDiscordId(newMember.id);
    if (res) {
      console.log(
        `[RUSHED Bot] Role update synced for ${newMember.user.tag}: role=${res.role}, status=${res.status}`
      );
    }
  });

  // Auto-register slash commands immediately whenever the bot is added to a new server (e.g. public community server)
  c.on('guildCreate', async guild => {
    console.log(`[RUSHED Bot] Joined new server: ${guild.name} (${guild.id})`);
    await registerCommands(guild.id);
  });

  c.on('guildMemberAdd', async member => {
    // 1. Multi-server Welcome Embed + optional auto-role
    await handleWelcomeMember(member);
    // 2. Scouting Dashboard role sync (only on main RUSHED scouting server)
    const settings = await getSettings();
    if (member.guild.id !== settings.guildId) return;
    await syncByDiscordId(member.id);
  });

  c.on('guildMemberRemove', async member => {
    const settings = await getSettings();
    if (member.guild.id !== settings.guildId) return;
    const res = await syncByDiscordId(member.id);
    if (res) {
      console.log(`[RUSHED Bot] Member left server, synced ${member.id}: status=${res.status}`);
    }
  });

  c.on('messageCreate', msg => {
    try {
      handleTicketMessage(msg, supabase);
    } catch {}
  });

  const soulforge = GAME_GUILD_ID ? attachSoulforge(c, GAME_GUILD_ID) : null;

  c.on('interactionCreate', async interaction => {
    if (await soulforge?.(interaction)) return;
    try {
      const handledTicket = await handleTicketInteraction(interaction, {
        supabase,
        syncByDiscordId,
        pushRoleToDiscord,
        dashboardUrl: DASHBOARD_URL,
      });
      if (handledTicket) return;

      const handledForm = await handleFormInteraction(interaction, {
        supabase,
        defaultGuildId: interaction.guildId || DEFAULT_GUILD_ID,
      });
      if (handledForm) return;

      const handledWelcome = await handleWelcomeInteraction(interaction);
      if (handledWelcome) return;
    } catch (err) {
      console.error('[RUSHED Bot] Ticket/Form interaction failed:', err);
      if (interaction.isRepliable()) {
        const msg = `Error: ${err.message || 'Something went wrong.'}`;
        if (interaction.deferred || interaction.replied) await interaction.editReply(msg).catch(() => {});
        else await interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
      }
      return;
    }

  if (!interaction.isChatInputCommand()) return;
  const { commandName } = interaction;

  try {
    if (commandName === 'link') {
      await interaction.deferReply({ ephemeral: true });
      const rawCode = interaction.options.getString('code', true).trim().toUpperCase();
      const { data: linkRow, error } = await supabase
        .from('discord_link_codes')
        .select('*')
        .eq('code', rawCode)
        .is('used_at', null)
        .maybeSingle();

      if (error || !linkRow) {
        return interaction.editReply('That link code is invalid or already used. Generate a fresh one on the dashboard.');
      }
      if (new Date(linkRow.expires_at) < new Date()) {
        return interaction.editReply('That link code has expired. Generate a new one on the dashboard.');
      }

      // Make sure this Discord user isn't already linked to another dashboard account
      const { data: existing } = await supabase
        .from('profiles')
        .select('id,username')
        .eq('discord_id', interaction.user.id)
        .neq('id', linkRow.user_id)
        .maybeSingle();
      if (existing) {
        return interaction.editReply(
          `Your Discord account is already linked to dashboard user **${existing.username}**.`
        );
      }

      const nowIso = new Date().toISOString();
      await supabase
        .from('profiles')
        .update({
          discord_id: interaction.user.id,
          discord: interaction.user.username.slice(0, 40),
          discord_avatar: interaction.user.displayAvatarURL({ size: 128 }),
          discord_sync_requested_at: nowIso,
        })
        .eq('id', linkRow.user_id);

      await supabase.from('discord_link_codes').update({ used_at: nowIso }).eq('code', rawCode);

      const { data: prof } = await supabase
        .from('profiles')
        .select('id,username,discord,discord_id,role,status,approved_at')
        .eq('id', linkRow.user_id)
        .maybeSingle();
      const res = await syncProfile(prof);

      if (res?.status === 'approved') {
        return interaction.editReply(
          `Linked & verified! Your dashboard role is **${ROLE_LABELS[res.role] || res.role}**.\nOpen the dashboard: ${DASHBOARD_URL}`
        );
      }
      return interaction.editReply(
        `Your Discord account is now linked! ${res?.note || 'Once you have a Learning or Scout role in this server, your access unlocks automatically.'}`
      );
    }

    if (commandName === 'sync') {
      await interaction.deferReply({ ephemeral: true });
      const res = await syncByDiscordId(interaction.user.id);
      if (!res) {
        return interaction.editReply(
          `Your Discord account isn't linked to a dashboard profile yet.\nSign in with Discord at ${DASHBOARD_URL} (or link via \`/link CODE\`).`
        );
      }
      return interaction.editReply(
        `Sync complete!\n• **Status:** ${res.status}\n• **Dashboard role:** ${ROLE_LABELS[res.role] || res.role}\n• ${res.note || ''}\n${DASHBOARD_URL}`
      );
    }

    if (commandName === 'dashboard') {
      await interaction.deferReply({ ephemeral: true });
      const { data: prof } = await supabase
        .from('profiles')
        .select('username,role,status,discord_sync_note')
        .eq('discord_id', interaction.user.id)
        .maybeSingle();
      if (!prof) {
        return interaction.editReply(
          `Open the RUSHED Scouting Dashboard and press **Sign in with Discord**:\n${DASHBOARD_URL}`
        );
      }
      return interaction.editReply(
        `**RUSHED Scouting Dashboard**\n• **Account:** ${prof.username}\n• **Role:** ${ROLE_LABELS[prof.role] || prof.role}\n• **Access:** ${prof.status}\n${prof.discord_sync_note ? `• ${prof.discord_sync_note}\n` : ''}${DASHBOARD_URL}`
      );
    }

    if (commandName === 'sync-all') {
      await interaction.deferReply({ ephemeral: true });
      const { total, synced } = await syncAllLinkedProfiles();
      return interaction.editReply(`Synced **${synced}/${total}** linked dashboard accounts with the RUSHED Discord server.`);
    }

    // ---------- Roblox scouting commands ----------
    if (commandName === 'game') {
      await interaction.deferReply();
      const input = interaction.options.getString('game', true);
      const g = await getGameByInput(input);
      const eff = calcEff(g.ccu, g.visits);
      const { data: onDash } = await supabase
        .from('games')
        .select('status,contact_status')
        .or(`universe_id.eq.${g.universeId},link.eq.${g.placeId}`)
        .limit(1)
        .maybeSingle();
      const bioLinks = extractLinksFromText(g.description);

      const emb = new EmbedBuilder()
        .setColor(eff >= 2 ? 0x2fb46c : 0xf34b3f)
        .setTitle(g.name)
        .setURL(g.url)
        .setDescription(
          `By **${g.creatorName}** (${g.creatorType}) · **${g.genre}** · [Creator Exchange Analytics ↗](${creatorExchangeUrl(g.universeId, g.name)})` +
            (onDash ? `\n📌 **On RUSHED Dashboard:** \`${onDash.status}\` · outreach \`${onDash.contact_status}\`` : '')
        )
        .addFields(
          { name: 'CCU', value: fmtNum(g.ccu), inline: true },
          { name: 'Visits', value: fmtNum(g.visits), inline: true },
          { name: 'Efficiency Factor', value: `**${eff.toFixed(2)}** (${effVerdict(eff)})`, inline: true },
          { name: 'Likes', value: g.likePct != null ? `${g.likePct}% (${fmtNum(g.upVotes)}↑ / ${fmtNum(g.downVotes)}↓)` : '—', inline: true },
          { name: 'Favorites', value: fmtNum(g.favorites), inline: true },
          { name: 'Last Updated', value: daysAgoText(g.updated), inline: true }
        )
        .setFooter({ text: `Place ID: ${g.placeId} · Universe ID: ${g.universeId}` })
        .setTimestamp();
      if (g.iconUrl) emb.setThumbnail(g.iconUrl);
      if (bioLinks.length) {
        emb.addFields({
          name: 'Links in Description',
          value: bioLinks.slice(0, 5).map(l => `• **${l.label}:** ${l.value}`).join('\n'),
        });
      }
      return interaction.editReply({ embeds: [emb] });
    }

    if (commandName === 'group') {
      await interaction.deferReply();
      const input = interaction.options.getString('group', true);
      const grp = await getGroupInfo(input);
      const links = extractLinksFromText(`${grp.description}\n${grp.shout || ''}`);

      const emb = new EmbedBuilder()
        .setColor(0x7658ef)
        .setTitle(`${grp.name}${grp.hasVerifiedBadge ? ' ✓' : ''}`)
        .setURL(grp.url)
        .setDescription(grp.description ? grp.description.slice(0, 450) : '*No group description.*')
        .addFields(
          { name: 'Members', value: grp.memberCount.toLocaleString(), inline: true },
          {
            name: 'Owner',
            value: grp.owner
              ? `[${grp.owner.displayName} (@${grp.owner.username})](https://www.roblox.com/users/${grp.owner.id}/profile)`
              : 'None (unowned)',
            inline: true,
          },
          { name: 'Public Join', value: grp.publicEntryAllowed ? 'Yes' : 'Approval required', inline: true }
        )
        .setFooter({ text: `Group ID: ${grp.id}` })
        .setTimestamp();
      if (grp.iconUrl) emb.setThumbnail(grp.iconUrl);
      if (grp.shout) emb.addFields({ name: 'Group Shout', value: grp.shout.slice(0, 300) });
      if (links.length) {
        emb.addFields({
          name: 'Public Links Found',
          value: links.slice(0, 5).map(l => `• **${l.label}:** ${l.value}`).join('\n'),
        });
      }
      return interaction.editReply({ embeds: [emb] });
    }

    if (commandName === 'groupgames') {
      await interaction.deferReply();
      const input = interaction.options.getString('group', true);
      const { group, games } = await getGroupGames(input);

      const emb = new EmbedBuilder()
        .setColor(0xf34b3f)
        .setTitle(`Public Games · ${group.name}`)
        .setURL(group.url)
        .setFooter({ text: `Group ID: ${group.id} · ${games.length} public game${games.length === 1 ? '' : 's'}` })
        .setTimestamp();
      if (group.iconUrl) emb.setThumbnail(group.iconUrl);

      if (!games.length) {
        emb.setDescription('This group has no public games listed.');
      } else {
        const lines = games.slice(0, 12).map((g, i) => {
          const eff = calcEff(g.ccu, g.visits);
          return `**${i + 1}. [${g.name}](${g.url})**\n` +
            `   CCU: **${fmtNum(g.ccu)}** · Visits: ${fmtNum(g.visits)} · Eff: **${eff.toFixed(2)}** · Likes: ${g.likePct != null ? `${g.likePct}%` : '—'} · Updated ${daysAgoText(g.updated)}`;
        });
        emb.setDescription(lines.join('\n\n').slice(0, 4000));
      }
      return interaction.editReply({ embeds: [emb] });
    }

    if (commandName === 'socials') {
      await interaction.deferReply();
      const input = interaction.options.getString('user', true);
      const u = await getUserSocials(input);

      const emb = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${u.displayName} (@${u.username})${u.hasVerifiedBadge ? ' ✓' : ''}`)
        .setURL(u.url)
        .setDescription(u.description ? u.description.slice(0, 500) : '*No bio on profile.*')
        .addFields(
          {
            name: 'Public Socials & Bio Links',
            value: u.links.length
              ? u.links.slice(0, 8).map(l => `• **${l.label}:** ${l.value}`).join('\n')
              : 'No public social links found on this profile.',
          },
          {
            name: 'Owned Groups',
            value: u.ownedGroups.length
              ? u.ownedGroups.map(g => `• [${g.name}](https://www.roblox.com/groups/${g.id}) (${fmtNum(g.members)} members)`).join('\n')
              : 'None found.',
          }
        )
        .setFooter({ text: `Roblox User ID: ${u.id}${u.isBanned ? ' · BANNED' : ''}` })
        .setTimestamp();
      if (u.avatarUrl) emb.setThumbnail(u.avatarUrl);
      return interaction.editReply({ embeds: [emb] });
    }

    if (commandName === 'track') {
      await interaction.deferReply();
      const input = interaction.options.getString('game', true);
      const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
      const g = await getGameByInput(input);
      const list = loadTracked();
      const existing = list.find(t => t.guildId === interaction.guildId && t.universeId === g.universeId);
      if (existing) {
        return interaction.editReply(`Already tracking **${g.name}** in <#${existing.channelId}>.`);
      }
      list.push({
        guildId: interaction.guildId,
        channelId: targetChannel.id,
        addedBy: interaction.user.id,
        addedAt: new Date().toISOString(),
        universeId: g.universeId,
        placeId: g.placeId,
        name: g.name,
        url: g.url,
        startCcu: g.ccu,
        lastCcu: g.ccu,
        peakCcu: g.ccu,
        startVisits: g.visits,
        lastVisits: g.visits,
        lastUpdated: g.updated,
        lastCheckedAt: new Date().toISOString(),
      });
      saveTracked(list);

      const eff = calcEff(g.ccu, g.visits);
      const emb = new EmbedBuilder()
        .setColor(0x2fb46c)
        .setTitle(`Now tracking · ${g.name}`)
        .setURL(g.url)
        .setDescription(`Alerts for game updates and major CCU swings will post in <#${targetChannel.id}> (checked every 10 minutes).`)
        .addFields(
          { name: 'Starting CCU', value: fmtNum(g.ccu), inline: true },
          { name: 'Visits', value: fmtNum(g.visits), inline: true },
          { name: 'Efficiency', value: eff.toFixed(2), inline: true }
        )
        .setFooter({ text: `Place ID: ${g.placeId}` })
        .setTimestamp();
      if (g.iconUrl) emb.setThumbnail(g.iconUrl);
      return interaction.editReply({ embeds: [emb] });
    }

    if (commandName === 'tracked') {
      await interaction.deferReply();
      const list = loadTracked().filter(t => t.guildId === interaction.guildId);
      if (!list.length) {
        return interaction.editReply('No games are being tracked yet. Use `/track` with a Roblox game link or Place ID.');
      }
      // Refresh live stats before displaying
      const fresh = await getGamesByUniverses(list.map(t => t.universeId)).catch(() => []);
      const byUid = new Map(fresh.map(g => [g.universeId, g]));
      const lines = list.map((t, i) => {
        const g = byUid.get(t.universeId);
        const ccu = g ? g.ccu : t.lastCcu;
        const visits = g ? g.visits : t.lastVisits;
        const delta = ccu - (Number(t.startCcu) || 0);
        const sign = delta > 0 ? '+' : '';
        const eff = calcEff(ccu, visits);
        return `**${i + 1}. [${g ? g.name : t.name}](${t.url})** (\`${t.placeId}\`)\n` +
          `   CCU: **${fmtNum(ccu)}** (${sign}${fmtNum(delta)} since tracked · peak ${fmtNum(Math.max(t.peakCcu || 0, ccu))}) · Eff: **${eff.toFixed(2)}** · <#${t.channelId}>`;
      });
      const emb = new EmbedBuilder()
        .setColor(0xf34b3f)
        .setTitle(`Tracked Roblox Games (${list.length})`)
        .setDescription(lines.join('\n\n').slice(0, 4000))
        .setFooter({ text: 'Use /untrack <place ID or name> to stop tracking a game' })
        .setTimestamp();
      return interaction.editReply({ embeds: [emb] });
    }

    if (commandName === 'untrack') {
      await interaction.deferReply();
      const raw = interaction.options.getString('game', true).trim();
      const place = extractPlaceId(raw);
      const q = raw.toLowerCase();
      const list = loadTracked();
      const idx = list.findIndex(
        t =>
          t.guildId === interaction.guildId &&
          ((place && (t.placeId === place || t.universeId === place)) ||
            t.name.toLowerCase().includes(q))
      );
      if (idx === -1) {
        return interaction.editReply(`Couldn't find a tracked game matching \`${raw}\`. Run \`/tracked\` to see active games.`);
      }
      const [removed] = list.splice(idx, 1);
      saveTracked(list);
      return interaction.editReply(`Stopped tracking **${removed.name}** (\`${removed.placeId}\`).`);
    }
  } catch (err) {
    console.error(`[RUSHED Bot] Command /${commandName} failed:`, err);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(`Error: ${err.message || 'Something went wrong running that command.'}`);
    }
    }
  });
}

async function startBot(withMessageContent = true) {
  const intents = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
  ];
  if (GAME_GUILD_ID) intents.push(GatewayIntentBits.GuildVoiceStates);
  if (withMessageContent) intents.push(GatewayIntentBits.MessageContent);

  client = new Client({ intents });
  attachClientEvents(client);

  try {
    await client.login(DISCORD_TOKEN);
  } catch (err) {
    if (/disallowed intents/i.test(err.message) && withMessageContent) {
      console.warn(
        '[RUSHED Bot] Message Content Intent is OFF in Discord Developer Portal — starting safely without it. Turn ON "Message Content Intent" (Bot → Privileged Gateway Intents) to mirror user messages live into Dashboard Tickets & HTML transcripts.'
      );
      try {
        client.destroy();
      } catch {}
      return startBot(false);
    }
    if (/disallowed intents/i.test(err.message)) {
      console.error(
        '[RUSHED Bot] Enable "Server Members Intent" in Discord Developer Portal → Bot → Privileged Gateway Intents, then restart the bot.'
      );
    } else if (/invalid token/i.test(err.message)) {
      console.error(
        '[RUSHED Bot] Invalid Discord token! Check DISCORD_BOT_TOKEN in your .env — use the Bot Token (Discord Developer Portal → Bot → Reset Token), NOT the OAuth2 Client Secret.'
      );
    } else {
      console.error('[RUSHED Bot] Login failed:', err.message);
    }
    process.exit(1);
  }
}

startBot(process.env.DISABLE_MESSAGE_CONTENT !== 'true');

// Second bot (Soulforge game server), only if its token is set and one-bot mode is off.
// Loaded separately so it can't stop the RUSHED bot starting.
const GAME_BOT_TOKEN = clean(process.env.GAME_BOT_TOKEN);
if (GAME_GUILD_ID) {
  if (GAME_BOT_TOKEN) console.log('[Soulforge] One-bot mode is on (GAME_GUILD_ID), so the separate Soulforge bot stays off.');
} else if (GAME_BOT_TOKEN && GAME_BOT_TOKEN === DISCORD_TOKEN) {
  console.error('[Soulforge] GAME_BOT_TOKEN is the same as the RUSHED token. It needs its own bot from the Discord Developer Portal.');
} else if (GAME_BOT_TOKEN) {
  import('./soulforge/index.js')
    .then(m => m.startSoulforge(GAME_BOT_TOKEN))
    .catch(err => console.error('[Soulforge] Could not start:', err.message));
}
