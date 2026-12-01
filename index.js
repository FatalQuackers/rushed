// RUSHED Discord Bot — links Discord accounts to the Scouting Dashboard
// and syncs roles automatically from the official RUSHED Discord server.
import 'dotenv/config';
import { config as loadEnv } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Client,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';
import { createClient } from '@supabase/supabase-js';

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

// ---------- Slash commands ----------
const commands = [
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
].map(c => c.toJSON());

async function registerCommands(guildId) {
  try {
    const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
    await rest.put(Routes.applicationGuildCommands(client.user.id, guildId), { body: commands });
    console.log(`[RUSHED Bot] Registered ${commands.length} slash commands on server ${guildId}.`);
  } catch (err) {
    console.error('[RUSHED Bot] Failed registering slash commands:', err.message);
  }
}

// ---------- Discord client ----------
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

client.once('clientReady', async () => {
  console.log(`[RUSHED Bot] Logged in as ${client.user.tag}`);
  const settings = await getSettings(true);
  await registerCommands(settings.guildId);
  await sendHeartbeat();
  await syncAllLinkedProfiles();

  // Keep heartbeat fresh so Dashboard shows "Bot online"
  setInterval(sendHeartbeat, 60_000);
  // Fast poll for new sign-ins / manual "Sync role now" button clicks
  setInterval(syncPendingRequests, 10_000);
  // Periodic full safety sync every 15 minutes
  setInterval(syncAllLinkedProfiles, 15 * 60_000);

  // Instant Supabase Realtime listener when someone signs in with Discord or clicks Sync
  supabase
    .channel('rushed-profile-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, async payload => {
      const row = payload.new;
      if (!row || !row.discord_id) return;
      if (
        row.discord_sync_requested_at &&
        (!row.discord_synced_at ||
          new Date(row.discord_sync_requested_at) > new Date(row.discord_synced_at))
      ) {
        console.log(`[RUSHED Bot] Instant sync triggered for ${row.username} (${row.discord_id})`);
        await syncProfile(row);
      }
    })
    .subscribe(status => {
      console.log(`[RUSHED Bot] Supabase Realtime status: ${status}`);
    });
});

// Live role changes in the RUSHED server → update dashboard immediately
client.on('guildMemberUpdate', async (oldMember, newMember) => {
  const settings = await getSettings();
  if (newMember.guild.id !== settings.guildId) return;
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

client.on('guildMemberAdd', async member => {
  const settings = await getSettings();
  if (member.guild.id !== settings.guildId) return;
  await syncByDiscordId(member.id);
});

client.on('guildMemberRemove', async member => {
  const settings = await getSettings();
  if (member.guild.id !== settings.guildId) return;
  const res = await syncByDiscordId(member.id);
  if (res) {
    console.log(`[RUSHED Bot] Member left server, synced ${member.id}: status=${res.status}`);
  }
});

client.on('interactionCreate', async interaction => {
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
  } catch (err) {
    console.error(`[RUSHED Bot] Command /${commandName} failed:`, err);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply('Something went wrong running that command. Check the bot console logs.');
    }
  }
});

client.login(DISCORD_TOKEN).catch(err => {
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
});
