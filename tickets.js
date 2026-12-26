// RUSHED Ultra-Advanced Ticket System
// Features:
//  - 5-department dropdown panel + tailored pre-ticket Intake Modals
//  - Live Supabase Member & Scout Academy Dossier auto-attached to every ticket
//  - Claim / Unclaim, Priority cycling (Low/Normal/High/Urgent), Transfer, Escalate to Owners
//  - 1-Click "Sync Role" + 1-Click "Promote to Scout" (two-way Website <-> Discord!)
//  - In-ticket Staff Quick-Reply Snippets dropdown + custom /ticket-snippet add/remove/list
//  - Private Staff Discussion Thread button + hidden /ticket-note internal staff notes
//  - 24h Inactivity Alert button + automatic background SLA auto-close watcher
//  - Close with Reason Modal → Lock → Reopen / Dark-Mode HTML Transcript / Delete
//  - Self-contained Discord-styled HTML Transcripts (with staff notes section) to #ticket-logs + opener DM
//  - 5-star DM CSAT feedback rating buttons + /ticket-stats SLA & Staff Leaderboard analytics
//  - Ticket blacklist, max-open protection, persistent JSON storage (git-ignored)

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = join(__dirname, 'tickets-config.json');
const DATA_FILE = join(__dirname, 'tickets-data.json');

export const DEPARTMENTS = {
  access: {
    id: 'access',
    label: 'Dashboard Access & Role Sync',
    emoji: '🎫',
    short: 'access',
    desc: 'Help signing in with Discord, /link codes, or missing Learning/Scout roles',
    color: 0x5865f2,
    q1: 'Dashboard or Roblox username',
    q2: 'What issue are you having with access or role sync?',
  },
  promotion: {
    id: 'promotion',
    label: 'Scout Promotion & Academy Review',
    emoji: '🎓',
    short: 'promo',
    desc: 'Finished Scout Academy (6 courses, drill & 3 trials) and ready for Scout',
    color: 0x2fb46c,
    q1: 'Dashboard username & Roblox username',
    q2: 'List your completed courses, drill result & trial game links',
  },
  deal: {
    id: 'deal',
    label: 'Game Acquisition / Deal Pitch',
    emoji: '🎮',
    short: 'deal',
    desc: 'Discuss a hot acquisition lead, valuation, or developer reply with Staff',
    color: 0xf34b3f,
    q1: 'Roblox Game Link / Place ID',
    q2: 'Summary of the deal, dev response, or asking price',
  },
  branch: {
    id: 'branch',
    label: 'Studio Branches & Partnerships',
    emoji: '🤝',
    short: 'branch',
    desc: 'Toaster Productionz, To have Fun!!, dev roles, or studio partnerships',
    color: 0x7658ef,
    q1: 'Branch or Group / Portfolio Link',
    q2: 'How would you like to collaborate or get involved?',
  },
  support: {
    id: 'support',
    label: 'General Support & Reports',
    emoji: '🛠️',
    short: 'support',
    desc: 'Any other questions, bug reports, or private issues for Staff',
    color: 0xffdf61,
    q1: 'Topic / Subject',
    q2: 'Describe how our Staff team can help you',
  },
};

const BUILTIN_SNIPPETS = {
  link: {
    label: 'How to Link Discord',
    emoji: '🔑',
    text: 'To link your account: open the RUSHED Dashboard (https://fatalquackers.github.io/rushed/dashboard/), click **Sign in with Discord** (or **Link with /link Code** on an existing email account and run `/link CODE` here). Then run `/sync` to refresh your role!',
  },
  academy: {
    label: 'Scout Academy Requirements',
    emoji: '🎓',
    text: 'To qualify for the **Scout** role from **Learning**, open **Dashboard → Scout Academy**:\n1. Answer the **5 quick check questions**\n2. Send **3 games** in "Find 3 games" (each counts as soon as you send it)\nThen reply here and Staff will promote you!',
  },
  info: {
    label: 'Need More Details',
    emoji: '📋',
    text: 'Could you share a bit more info so we can sort this out fast? Please drop your **Roblox game link / username** and any screenshots if relevant.',
  },
  promoted: {
    label: 'Welcome to Scout!',
    emoji: '🎉',
    text: 'Congrats — you\'ve been promoted to **Scout**! Your role is synced both here in Discord and on the dashboard. Refresh the dashboard to unlock **Submit a Game**, **Review Queue**, and **Dev Outreach**!',
  },
};

const PRIORITIES = {
  low: { key: 'low', label: 'Low', emoji: '🟢', color: 0x2fb46c, next: 'normal' },
  normal: { key: 'normal', label: 'Normal', emoji: '🟡', color: 0x5865f2, next: 'high' },
  high: { key: 'high', label: 'High', emoji: '🟠', color: 0xf59e0b, next: 'urgent' },
  urgent: { key: 'urgent', label: 'Urgent', emoji: '🔴', color: 0xf34b3f, next: 'low' },
};

const ROLE_LABELS = {
  founder: 'Founder',
  co_founder: 'Co-Founder',
  management: 'Management',
  scout_lead: 'Scout Lead',
  scout: 'Scout',
  learning: 'Learning',
};

function loadJson(file, fallback) {
  try {
    if (!existsSync(file)) return structuredClone(fallback);
    return { ...structuredClone(fallback), ...JSON.parse(readFileSync(file, 'utf8')) };
  } catch {
    return structuredClone(fallback);
  }
}

function saveJson(file, data) {
  try {
    writeFileSync(file, JSON.stringify(data, null, 2));
  } catch (err) {
    console.warn(`[Tickets] Failed saving ${file}:`, err.message);
  }
}

const DEFAULT_CONFIG = { guilds: {} };
const DEFAULT_DATA = {
  counter: 0,
  tickets: {},    // channelId -> ticket object
  closed: [],     // archived summaries for /ticket-stats
  ratings: [],    // { ticketNum, guildId, userId, staffId, stars, at }
  blacklist: {},  // guildId -> { userId: { reason, by, at } }
  snippets: {},   // guildId -> { key: { label, text } }
};

export function getGuildConfig(guildId) {
  const cfg = loadJson(CONFIG_FILE, DEFAULT_CONFIG);
  return cfg.guilds[guildId] || {
    categoryId: null,
    supportRoleId: null,
    supportRoleIds: [],
    ownerRoleId: null,
    logChannelId: null,
    maxOpen: 2,
  };
}

function getStaffRoleIds(gCfg) {
  const set = new Set();
  if (gCfg?.supportRoleId) set.add(String(gCfg.supportRoleId));
  if (Array.isArray(gCfg?.supportRoleIds)) {
    for (const id of gCfg.supportRoleIds) {
      if (/^\d{15,22}$/.test(String(id))) set.add(String(id));
    }
  }
  return [...set];
}

function parseRoleIds(raw) {
  const matches = String(raw || '').match(/\d{15,22}/g) || [];
  return [...new Set(matches)];
}

// Sort saved staff/owner IDs into real roles, real members, and IDs that no longer
// exist in this server. discord.js refuses the whole channel if one ID is unknown.
export async function resolveAccessIds(guild, ids) {
  const out = { roles: [], members: [], missing: [] };
  for (const id of new Set(ids.filter(Boolean).map(String))) {
    if (guild.roles.cache.has(id)) out.roles.push(id);
    else if (await guild.roles.fetch(id).catch(() => null)) out.roles.push(id);
    else if (await guild.members.fetch(id).catch(() => null)) out.members.push(id);
    else out.missing.push(id);
  }
  return out;
}

function setGuildConfig(guildId, patch) {
  const cfg = loadJson(CONFIG_FILE, DEFAULT_CONFIG);
  cfg.guilds[guildId] = { ...getGuildConfig(guildId), ...patch };
  saveJson(CONFIG_FILE, cfg);
  return cfg.guilds[guildId];
}

function loadData() {
  return loadJson(DATA_FILE, DEFAULT_DATA);
}

function saveData(data) {
  saveJson(DATA_FILE, data);
}

const escHtml = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtDuration(ms) {
  if (!ms || ms < 0) return '—';
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return '<1m';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return hrs < 24 ? `${hrs}h ${rem}m` : `${Math.floor(hrs / 24)}d ${hrs % 24}h`;
}

function isStaffMember(member, gCfg) {
  if (!member) return false;
  if (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageChannels) ||
    member.permissions.has(PermissionFlagsBits.ManageRoles)
  ) {
    return true;
  }
  for (const rid of getStaffRoleIds(gCfg)) {
    if (member.roles.cache.has(rid)) return true;
  }
  if (gCfg.ownerRoleId && member.roles.cache.has(gCfg.ownerRoleId)) return true;
  return false;
}

// ---------- Slash command definitions ----------
export const ticketCommands = [
  new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Configure & post the ultra-advanced RUSHED Ticket Panel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(o =>
      o.setName('channel').setDescription('Channel to post the panel in (defaults to here)').addChannelTypes(ChannelType.GuildText)
    )
    .addChannelOption(o =>
      o.setName('category').setDescription('Category where new ticket channels are created').addChannelTypes(ChannelType.GuildCategory)
    )
    .addRoleOption(o =>
      o.setName('support_role').setDescription('Primary Staff / Support role that can view and handle tickets')
    )
    .addStringOption(o =>
      o.setName('staff_roles').setDescription('Extra Staff role IDs or mentions (comma or space separated)')
    )
    .addRoleOption(o =>
      o.setName('owner_role').setDescription('Owner / Management role pinged on escalations')
    )
    .addChannelOption(o =>
      o.setName('log_channel').setDescription('Channel where HTML transcripts, audit events & ratings are logged').addChannelTypes(ChannelType.GuildText)
    )
    .addIntegerOption(o =>
      o.setName('max_open').setDescription('Max open tickets per user (default 2)').setMinValue(1).setMaxValue(5)
    ),
  new SlashCommandBuilder()
    .setName('ticket-close')
    .setDescription('Lock & close the current ticket (with Reopen / Transcript / Delete controls)')
    .addStringOption(o => o.setName('reason').setDescription('Optional close reason')),
  new SlashCommandBuilder()
    .setName('ticket-add')
    .setDescription('Add a member to the current ticket channel')
    .addUserOption(o => o.setName('user').setDescription('User to add').setRequired(true)),
  new SlashCommandBuilder()
    .setName('ticket-remove')
    .setDescription('Remove a member from the current ticket channel')
    .addUserOption(o => o.setName('user').setDescription('User to remove').setRequired(true)),
  new SlashCommandBuilder()
    .setName('ticket-rename')
    .setDescription('Rename the current ticket channel')
    .addStringOption(o => o.setName('name').setDescription('New channel name suffix').setRequired(true)),
  new SlashCommandBuilder()
    .setName('ticket-priority')
    .setDescription('Change the priority of the current ticket')
    .addStringOption(o =>
      o
        .setName('level')
        .setDescription('Priority level')
        .setRequired(true)
        .addChoices(
          { name: '🟢 Low', value: 'low' },
          { name: '🟡 Normal', value: 'normal' },
          { name: '🟠 High', value: 'high' },
          { name: '🔴 Urgent', value: 'urgent' }
        )
    ),
  new SlashCommandBuilder()
    .setName('ticket-claim')
    .setDescription('Claim or unclaim the current ticket'),
  new SlashCommandBuilder()
    .setName('ticket-transfer')
    .setDescription('Transfer the current ticket to another Staff member')
    .addUserOption(o => o.setName('staff').setDescription('Staff member to assign').setRequired(true)),
  new SlashCommandBuilder()
    .setName('ticket-note')
    .setDescription('Save a private Staff-only internal note on this ticket (hidden from user)')
    .addStringOption(o => o.setName('note').setDescription('Private note text').setRequired(true)),
  new SlashCommandBuilder()
    .setName('ticket-snippet')
    .setDescription('Manage custom Staff quick-reply snippets')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addSubcommand(s =>
      s
        .setName('add')
        .setDescription('Add or update a custom quick-reply snippet')
        .addStringOption(o => o.setName('name').setDescription('Short name (e.g. payout)').setRequired(true))
        .addStringOption(o => o.setName('text').setDescription('Reply message text').setRequired(true))
    )
    .addSubcommand(s =>
      s
        .setName('remove')
        .setDescription('Delete a custom snippet')
        .addStringOption(o => o.setName('name').setDescription('Snippet name to remove').setRequired(true))
    )
    .addSubcommand(s => s.setName('list').setDescription('List all available snippets')),
  new SlashCommandBuilder()
    .setName('ticket-transcript')
    .setDescription('Generate and export a dark-mode HTML transcript of this ticket right now'),
  new SlashCommandBuilder()
    .setName('ticket-blacklist')
    .setDescription('Blacklist or un-blacklist a user from opening tickets (Staff)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption(o => o.setName('user').setDescription('User to toggle blacklist').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason for blacklist')),
  new SlashCommandBuilder()
    .setName('ticket-stats')
    .setDescription('View live RUSHED Ticket System SLA, CSAT & Staff Leaderboard analytics'),
  new SlashCommandBuilder()
    .setName('ticket-convert')
    .setDescription('Convert an existing open ticket channel (e.g. Ticket Tool) into a RUSHED Ticket')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(o => o.setName('opener').setDescription('User who opened this ticket (auto-detected if blank)'))
    .addStringOption(o =>
      o
        .setName('department')
        .setDescription('Ticket department')
        .addChoices(
          { name: '🎫 Dashboard Access & Role Sync', value: 'access' },
          { name: '🎓 Scout Promotion & Academy Review', value: 'promotion' },
          { name: '🎮 Game Acquisition / Deal Pitch', value: 'deal' },
          { name: '🤝 Studio Branches & Partnerships', value: 'branch' },
          { name: '🛠️ General Support & Reports', value: 'support' }
        )
    ),
].map(c => c.toJSON());

// ---------- Live Supabase Ticket Mirror & Dashboard Action Bridge ----------
export async function mirrorTicketToSupabase(supabase, ticket, extra = {}) {
  try {
    await supabase.from('discord_tickets').upsert(
      {
        channel_id: ticket.channelId,
        ticket_num: ticket.num,
        guild_id: ticket.guildId,
        channel_name: extra.channelName || ticket.channelName || null,
        opener_discord_id: ticket.userId,
        opener_name: extra.openerName || ticket.openerName || ticket.userId,
        opener_avatar: extra.openerAvatar || ticket.openerAvatar || null,
        department: ticket.department,
        priority: ticket.priority,
        subject: ticket.answer1 || null,
        details: ticket.answer2 || null,
        status: extra.deleted ? 'deleted' : ticket.closed ? 'closed' : 'open',
        claimed_by_id: ticket.claimedBy || null,
        claimed_by_name: extra.claimedByName || ticket.claimedByName || null,
        escalated: !!ticket.escalated,
        staff_thread_id: ticket.staffThreadId || null,
        close_reason: ticket.closeReason || null,
        created_at: ticket.createdAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'channel_id' }
    );
  } catch (err) {
    if (!/does not exist/i.test(err?.message || '')) {
      console.warn('[Tickets] Supabase mirror error:', err.message);
    }
  }
}

export async function mirrorMessageToSupabase(supabase, channelId, { authorName, authorAvatar, isStaff, isInternalNote, content }) {
  if (!content) return;
  try {
    await supabase.from('discord_ticket_messages').insert({
      channel_id: channelId,
      author_name: String(authorName || 'User').slice(0, 60),
      author_avatar: authorAvatar || null,
      is_staff: !!isStaff,
      is_internal_note: !!isInternalNote,
      content: String(content).slice(0, 2000),
    });
  } catch {}
}

// Push every currently open local ticket to Supabase on startup so Dashboard → Tickets & Forms never misses pre-existing tickets
export async function syncAllOpenTicketsToSupabase(client, supabase) {
  const data = loadData();
  const list = Object.values(data.tickets || {});
  if (!list.length) return;
  let synced = 0;
  for (const ticket of list) {
    const ch = await client.channels.fetch(ticket.channelId).catch(() => null);
    if (!ch) continue;
    await mirrorTicketToSupabase(supabase, ticket, { channelName: ch.name });
    synced++;
  }
  if (synced) console.log(`[Tickets] Synced ${synced} open ticket(s) to Supabase Dashboard.`);
}

export async function processDashboardTicketActions(client, supabase, { pushRoleToDiscord, dashboardUrl }) {
  const { data: actions, error } = await supabase
    .from('discord_ticket_actions')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(25);
  if (error || !actions?.length) return;

  for (const act of actions) {
    let errMsg = null;
    try {
      const data = loadData();
      const ticket = data.tickets[act.channel_id];
      const ch = await client.channels.fetch(act.channel_id).catch(() => null);
      if (!ticket || !ch || !ch.isTextBased()) {
        throw new Error('Ticket channel not found or already deleted');
      }
      const p = act.payload || {};
      const gCfg = getGuildConfig(ticket.guildId);

      if (act.action === 'reply') {
        const text = String(p.text || '').trim();
        if (text) {
          const emb = new EmbedBuilder()
            .setColor(0x5865f2)
            .setAuthor({ name: `${act.actor_name} · RUSHED Staff (Dashboard)` })
            .setDescription(text)
            .setTimestamp();
          await ch.send({ embeds: [emb] });
          await mirrorMessageToSupabase(supabase, act.channel_id, {
            authorName: `${act.actor_name} (Dashboard)`,
            isStaff: true,
            isInternalNote: false,
            content: text,
          });
          if (!ticket.firstResponseAt) {
            ticket.firstResponseAt = new Date().toISOString();
            saveData(data);
          }
        }
      } else if (act.action === 'note') {
        const text = String(p.text || '').trim();
        if (text) {
          if (!Array.isArray(ticket.notes)) ticket.notes = [];
          ticket.notes.push({ authorId: null, authorTag: `${act.actor_name} (Dashboard)`, text, at: new Date().toISOString() });
          saveData(data);
          await mirrorMessageToSupabase(supabase, act.channel_id, {
            authorName: `${act.actor_name} (Dashboard)`,
            isStaff: true,
            isInternalNote: true,
            content: text,
          });
          await refreshTicketControlMessage(ch, ticket, supabase);
        }
      } else if (act.action === 'claim') {
        ticket.claimedBy = ticket.claimedByName === act.actor_name ? null : act.actor_id || 'dashboard';
        ticket.claimedByName = ticket.claimedBy ? act.actor_name : null;
        if (!ticket.firstResponseAt) ticket.firstResponseAt = new Date().toISOString();
        saveData(data);
        await ch.send(ticket.claimedBy ? `✋ Ticket claimed by **${act.actor_name}** (via Dashboard).` : `↩️ Ticket unclaimed by **${act.actor_name}**.`);
        await refreshTicketControlMessage(ch, ticket, supabase);
        await mirrorTicketToSupabase(supabase, ticket);
      } else if (act.action === 'priority') {
        const prio = PRIORITIES[p.level] || PRIORITIES.normal;
        ticket.priority = prio.key;
        saveData(data);
        const base = ch.name.replace(/^[🟢🟡🟠🔴]-/, '');
        await ch.setName(`${prio.emoji}-${base}`).catch(() => {});
        await refreshTicketControlMessage(ch, ticket, supabase);
        await mirrorTicketToSupabase(supabase, ticket, { channelName: ch.name });
      } else if (act.action === 'staff_thread') {
        if (!ticket.staffThreadId) {
          const thread = await ch.threads.create({
            name: `staff-notes-${String(ticket.num).padStart(3, '0')}`,
            type: ChannelType.PrivateThread,
            invitable: false,
          });
          await thread.send(`🧵 **Private Staff Thread** opened by **${act.actor_name}** from the RUSHED Dashboard.`);
          ticket.staffThreadId = thread.id;
          saveData(data);
          await refreshTicketControlMessage(ch, ticket, supabase);
          await mirrorTicketToSupabase(supabase, ticket);
        }
      } else if (act.action === 'escalate') {
        ticket.escalated = true;
        ticket.priority = 'urgent';
        saveData(data);
        const base = ch.name.replace(/^[🟢🟡🟠🔴]-(escalated-)?/, '');
        await ch.setName(`🔴-escalated-${base}`.slice(0, 95)).catch(() => {});
        const ping = gCfg.ownerRoleId ? `<@&${gCfg.ownerRoleId}> ` : '';
        await ch.send(`🚨 ${ping}Ticket escalated to Owners / Management by **${act.actor_name}** (via Dashboard)!`);
        await refreshTicketControlMessage(ch, ticket, supabase);
        await mirrorTicketToSupabase(supabase, ticket, { channelName: ch.name });
      } else if (act.action === 'promote') {
        const { data: prof } = await supabase
          .from('profiles')
          .select('id,username,discord_id,role,status')
          .eq('discord_id', ticket.userId)
          .maybeSingle();
        if (prof) {
          await supabase.from('profiles').update({ role: 'scout', status: 'approved', approved_at: new Date().toISOString() }).eq('id', prof.id);
          if (pushRoleToDiscord) await pushRoleToDiscord({ ...prof, role: 'scout', status: 'approved' });
          await ch.send(`🎉 <@${ticket.userId}> has been promoted to **Scout** by **${act.actor_name}** (via Dashboard)! Both Discord & Website roles are synced: ${dashboardUrl}`);
          await refreshTicketControlMessage(ch, ticket, supabase);
        }
      } else if (act.action === 'close') {
        await lockTicket(ch, ticket, client.user, p.reason || `Closed via Dashboard by ${act.actor_name}`, supabase);
      } else if (act.action === 'reopen') {
        ticket.closed = false;
        ticket.closeReason = null;
        saveData(data);
        await ch.permissionOverwrites.edit(ticket.userId, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true }).catch(() => {});
        await ch.send(`🔓 Ticket reopened by **${act.actor_name}** (via Dashboard).`);
        await refreshTicketControlMessage(ch, ticket, supabase);
        await mirrorTicketToSupabase(supabase, ticket);
      }
    } catch (err) {
      errMsg = err.message || 'Action failed';
    }
    await supabase
      .from('discord_ticket_actions')
      .update({ status: errMsg ? 'error' : 'done', error_msg: errMsg, processed_at: new Date().toISOString() })
      .eq('id', act.id);
  }
}

// ---------- Live Supabase Member & Academy Dossier ----------
async function fetchSupabaseDossier(supabase, discordId) {
  try {
    const { data: prof } = await supabase
      .from('profiles')
      .select('id,username,role,status,roblox,discord_synced_at')
      .eq('discord_id', discordId)
      .maybeSingle();
    if (!prof) return null;
    const [progRes, trialsRes, gamesRes] = await Promise.all([
      supabase.from('training_progress').select('module_id,completed').eq('user_id', prof.id),
      supabase.from('trial_submissions').select('link').eq('user_id', prof.id),
      supabase.from('games').select('status').eq('submitted_by', prof.id),
    ]);
    const prog = (progRes.data || []).filter(p => p.completed);
    const drillDone = prog.some(p => p.module_id === 'drill-case-studies');
    const coursesDone = prog.filter(p => p.module_id !== 'drill-case-studies').length;
    const trialsPassed = new Set((trialsRes.data || []).map(t => (String(t.link).match(/\d{5,}/) || [t.link])[0])).size;
    const trialsPending = (trialsRes.data || []).filter(t => t.status === 'pending').length;
    const approvedGames = (gamesRes.data || []).filter(g => g.status === 'approved').length;
    const readyForScout = coursesDone >= 6 && drillDone && trialsPassed >= 3;
    return {
      profileId: prof.id,
      username: prof.username,
      role: ROLE_LABELS[prof.role] || prof.role,
      rawRole: prof.role,
      status: prof.status,
      roblox: prof.roblox || 'Not set',
      coursesDone,
      drillDone,
      trialsPassed,
      trialsPending,
      approvedGames,
      readyForScout,
    };
  } catch {
    return null;
  }
}

function buildTicketEmbed(ticket, dossier) {
  const dept = DEPARTMENTS[ticket.department] || DEPARTMENTS.support;
  const prio = PRIORITIES[ticket.priority] || PRIORITIES.normal;
  const emb = new EmbedBuilder()
    .setColor(ticket.closed ? 0x5f5b55 : prio.color)
    .setTitle(`${prio.emoji} Ticket #${String(ticket.num).padStart(3, '0')} · ${dept.label}`)
    .setDescription(
      ticket.closed
        ? `🔒 **Status: Closed**${ticket.closeReason ? `\n**Reason:** ${ticket.closeReason}` : ''}`
        : `Welcome <@${ticket.userId}>! Our RUSHED Staff team has been notified.` +
            (ticket.escalated ? '\n🚨 **ESCALATED TO OWNERS / MANAGEMENT**' : '') +
            (ticket.alertedAt ? '\n⏳ **24h inactivity reminder active** — reply to keep this ticket open.' : '')
    )
    .addFields(
      { name: 'Opened By', value: `<@${ticket.userId}>`, inline: true },
      { name: 'Priority', value: `${prio.emoji} **${prio.label}**`, inline: true },
      {
        name: 'Claimed By',
        value: ticket.claimedBy
          ? /^\d{15,22}$/.test(String(ticket.claimedBy))
            ? `<@${ticket.claimedBy}>`
            : `**${ticket.claimedByName || 'Staff (Dashboard)'}**`
          : '*Unclaimed*',
        inline: true,
      },
      { name: dept.q1, value: ticket.answer1 || '—', inline: false },
      { name: dept.q2, value: ticket.answer2 || '—', inline: false }
    )
    .setFooter({
      text: `RUSHED Advanced Tickets · #${String(ticket.num).padStart(3, '0')}${ticket.notes?.length ? ` · ${ticket.notes.length} staff note(s)` : ''}`,
    })
    .setTimestamp(new Date(ticket.createdAt));

  if (dossier) {
    emb.addFields({
      name: '📊 Live RUSHED Dashboard Dossier',
      value:
        `• **Account:** ${dossier.username} · **Role:** \`${dossier.role}\` (\`${dossier.status}\`) · **Roblox:** ${dossier.roblox}\n` +
        `• **Scout Academy:** \`${dossier.coursesDone}/6\` courses · Drill: \`${dossier.drillDone ? 'Passed ✓' : 'Pending'}\` · Trials: \`${dossier.trialsPassed}/3\` sent` +
        (dossier.trialsPending ? ` (${dossier.trialsPending} waiting)` : '') +
        (dossier.readyForScout && dossier.rawRole === 'learning' ? '\n🏆 **CERTIFIED — READY FOR SCOUT ROLE!**' : '') +
        (dossier.approvedGames ? `\n• **Target Games Approved:** ${dossier.approvedGames}` : ''),
    });
  } else {
    emb.addFields({
      name: '📊 Live RUSHED Dashboard Dossier',
      value: '*Discord account not linked to the dashboard yet. Have them sign in with Discord or use `/link`.*',
    });
  }
  return emb;
}

function getAllSnippets(guildId) {
  const data = loadData();
  const custom = data.snippets?.[guildId] || {};
  const list = [];
  for (const [k, v] of Object.entries(BUILTIN_SNIPPETS)) {
    list.push({ key: k, label: v.label, emoji: v.emoji, text: v.text });
  }
  for (const [k, v] of Object.entries(custom)) {
    list.push({ key: `custom:${k}`, label: v.label || k, emoji: '⚡', text: v.text });
  }
  return list.slice(0, 25);
}

function buildActiveComponents(ticket, dossier) {
  const prio = PRIORITIES[ticket.priority] || PRIORITIES.normal;
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket_claim')
      .setLabel(ticket.claimedBy ? 'Unclaim' : 'Claim')
      .setEmoji(ticket.claimedBy ? '↩️' : '✋')
      .setStyle(ticket.claimedBy ? ButtonStyle.Secondary : ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('ticket_priority')
      .setLabel(prio.label)
      .setEmoji(prio.emoji)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_escalate')
      .setLabel('Escalate')
      .setEmoji('🚨')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!!ticket.escalated),
    new ButtonBuilder()
      .setCustomId('ticket_alert')
      .setLabel('24h Nudge')
      .setEmoji('🔔')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_close_btn')
      .setLabel('Close')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger)
  );

  const row2Buttons = [
    new ButtonBuilder()
      .setCustomId('ticket_sync_user')
      .setLabel('Sync Role')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_staff_thread')
      .setLabel('Staff Thread')
      .setEmoji('🧵')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!!ticket.staffThreadId),
  ];
  if (ticket.department === 'promotion' || (dossier && dossier.rawRole === 'learning')) {
    row2Buttons.push(
      new ButtonBuilder()
        .setCustomId('ticket_promote_scout')
        .setLabel('Promote → Scout')
        .setEmoji('⬆️')
        .setStyle(ButtonStyle.Success)
    );
  }
  const row2 = new ActionRowBuilder().addComponents(...row2Buttons);

  const snippets = getAllSnippets(ticket.guildId);
  const row3 = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('ticket_snippet_select')
      .setPlaceholder('⚡ Staff Quick-Reply Snippets…')
      .addOptions(
        snippets.map(s => ({
          label: s.label.slice(0, 100),
          value: s.key,
          description: s.text.replace(/\n/g, ' ').slice(0, 95),
          emoji: s.emoji,
        }))
      )
  );

  return [row1, row2, row3];
}

function buildClosedButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket_reopen').setLabel('Reopen').setEmoji('🔓').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('ticket_transcript').setLabel('Export HTML Transcript').setEmoji('📄').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('ticket_delete').setLabel('Delete & Log Transcript').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
  );
}

// ---------- Dark-mode HTML Transcript Generator ----------
async function generateHtmlTranscript(channel, ticket, includeStaffNotes = true) {
  const messages = [];
  let before;
  for (let i = 0; i < 4; i++) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || !batch.size) break;
    messages.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  messages.reverse();
  const dept = DEPARTMENTS[ticket.department] || DEPARTMENTS.support;
  const rows = messages
    .map(m => {
      const av = m.author?.displayAvatarURL?.({ size: 64 }) || '';
      const time = new Date(m.createdTimestamp).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
      const atts = [...m.attachments.values()]
        .map(a => `<div class="att"><a href="${escHtml(a.url)}" target="_blank">📎 ${escHtml(a.name)}</a></div>`)
        .join('');
      const embeds = (m.embeds || [])
        .map(
          e =>
            `<div class="emb">${e.title ? `<b>${escHtml(e.title)}</b>` : ''}${e.description ? `<p>${escHtml(e.description)}</p>` : ''}</div>`
        )
        .join('');
      return `<div class="msg">
        ${av ? `<img class="av" src="${escHtml(av)}" alt="">` : '<div class="av"></div>'}
        <div class="mbody">
          <div class="mhead"><b>${escHtml(m.author?.tag || 'Unknown')}</b>${m.author?.bot ? '<span class="bot">BOT</span>' : ''}<time>${escHtml(time)}</time></div>
          ${m.content ? `<div class="mtxt">${escHtml(m.content).replace(/\n/g, '<br>')}</div>` : ''}
          ${atts}${embeds}
        </div>
      </div>`;
    })
    .join('\n');

  const notesHtml =
    includeStaffNotes && ticket.notes?.length
      ? `<section class="notes"><h2>🔒 Internal Staff Notes</h2>${ticket.notes
          .map(n => `<div class="note"><b>${escHtml(n.authorTag)}</b> <time>${escHtml(n.at.slice(0, 19).replace('T', ' '))} UTC</time><p>${escHtml(n.text)}</p></div>`)
          .join('')}</section>`
      : '';

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>RUSHED Ticket #${ticket.num} Transcript</title>
<style>
body{margin:0;background:#111214;color:#dbdee1;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:28px}
.wrap{max-width:880px;margin:0 auto;background:#1e1f22;border:1px solid #2e3035;border-radius:14px;overflow:hidden}
header{padding:20px 24px;background:#171719;border-bottom:1px solid #2e3035}
header h1{margin:0 0 6px;font-size:20px;color:#fff}
header p{margin:0;font-size:12px;color:#949ba4}
.notes{padding:16px 24px;background:#26231a;border-bottom:1px solid #3f3823}
.notes h2{margin:0 0 10px;font-size:13px;color:#ffdf61;text-transform:uppercase;letter-spacing:.08em}
.note{padding:8px 10px;border-radius:8px;background:rgba(0,0,0,.22);margin-bottom:8px}.note p{margin:4px 0 0}
.list{padding:16px 24px;display:grid;gap:14px}
.msg{display:flex;gap:12px;align-items:flex-start}
.av{width:38px;height:38px;border-radius:50%;background:#5865f2;flex:none;object-fit:cover}
.mhead{display:flex;align-items:center;gap:8px;margin-bottom:2px}
.mhead b{color:#fff}
.mhead time{font-size:11px;color:#949ba4}
.bot{background:#5865f2;color:#fff;font-size:10px;padding:1px 5px;border-radius:4px;font-weight:700}
.mtxt{word-break:break-word}
.emb{margin-top:6px;padding:10px 12px;border-left:3px solid #f34b3f;background:#2b2d31;border-radius:6px}
.emb p{margin:4px 0 0;white-space:pre-wrap;font-size:13px}
.att{margin-top:6px}.att a{color:#00a8fc;text-decoration:none}
</style></head><body><div class="wrap"><header>
<h1>RUSHED Ticket #${String(ticket.num).padStart(3, '0')} — ${escHtml(dept.label)}</h1>
<p>Channel: #${escHtml(channel.name)} · Opener ID: ${escHtml(ticket.userId)} · Priority: ${escHtml(ticket.priority)} · Messages: ${messages.length}${ticket.closeReason ? ` · Close reason: ${escHtml(ticket.closeReason)}` : ''}</p>
</header>${notesHtml}<div class="list">${rows || '<p>No messages recorded.</p>'}</div></div></body></html>`;

  return {
    attachment: new AttachmentBuilder(Buffer.from(html, 'utf8'), {
      name: `rushed-ticket-${String(ticket.num).padStart(3, '0')}.html`,
    }),
    messageCount: messages.length,
  };
}

async function refreshTicketControlMessage(channel, ticket, supabase) {
  await mirrorTicketToSupabase(supabase, ticket, { channelName: channel.name });
  if (!ticket.controlMessageId) return;
  try {
    const msg = await channel.messages.fetch(ticket.controlMessageId);
    const dossier = await fetchSupabaseDossier(supabase, ticket.userId);
    await msg.edit({
      embeds: [buildTicketEmbed(ticket, dossier)],
      components: ticket.closed ? [buildClosedButtons()] : buildActiveComponents(ticket, dossier),
    });
  } catch {}
}

async function lockTicket(channel, ticket, actorUser, reason, supabase) {
  const data = loadData();
  const live = data.tickets[channel.id];
  if (!live) return false;
  live.closed = true;
  live.closedBy = actorUser.id;
  live.closedAt = new Date().toISOString();
  live.closeReason = reason || null;
  live.alertedAt = null;
  saveData(data);

  try {
    await channel.permissionOverwrites.edit(live.userId, {
      ViewChannel: true,
      SendMessages: false,
      ReadMessageHistory: true,
    });
  } catch {}

  await refreshTicketControlMessage(channel, live, supabase);
  await mirrorTicketToSupabase(supabase, live, { channelName: channel.name });
  const emb = new EmbedBuilder()
    .setColor(0x5f5b55)
    .setDescription(
      `🔒 Ticket locked by <@${actorUser.id}>.${reason ? `\n**Reason:** ${reason}` : ''}\nUse the controls below to **Reopen**, **Export HTML Transcript**, or **Delete**.`
    );
  await channel.send({ embeds: [emb], components: [buildClosedButtons()] });
  return true;
}

// Track first staff response time + clear 24h alert + mirror messages to Supabase for Dashboard!
export function handleTicketMessage(message, supabase) {
  if (!message.guild || message.author?.bot) return;
  const data = loadData();
  const ticket = data.tickets[message.channelId];
  if (!ticket || ticket.closed) return;
  let dirty = false;
  ticket.lastMessageAt = new Date().toISOString();
  if (message.author.id === ticket.userId && ticket.alertedAt) {
    ticket.alertedAt = null;
    dirty = true;
  } else if (message.author.id !== ticket.userId && !ticket.firstResponseAt) {
    ticket.firstResponseAt = new Date().toISOString();
    dirty = true;
  }
  if (dirty) saveData(data);
  if (supabase && message.content) {
    mirrorMessageToSupabase(supabase, message.channelId, {
      authorName: message.author.username,
      authorAvatar: message.author.displayAvatarURL({ size: 64 }),
      isStaff: message.author.id !== ticket.userId,
      isInternalNote: false,
      content: message.content,
    });
  }
}

// Background SLA watcher: auto-closes tickets 24h after a Staff 24h Nudge if the user didn't reply
export async function checkInactiveTickets(client, supabase) {
  const data = loadData();
  const cutoff = Date.now() - 24 * 3600_000;
  for (const ticket of Object.values(data.tickets)) {
    if (ticket.closed || !ticket.alertedAt) continue;
    if (new Date(ticket.alertedAt).getTime() > cutoff) continue;
    try {
      const ch = await client.channels.fetch(ticket.channelId);
      if (!ch || !ch.isTextBased()) {
        delete data.tickets[ticket.channelId];
        saveData(data);
        continue;
      }
      await lockTicket(ch, ticket, client.user, 'Auto-closed after 24h of inactivity following reminder.', supabase);
    } catch {}
  }
}

// ---------- Main interaction router for tickets ----------
export async function handleTicketInteraction(
  interaction,
  { supabase, syncByDiscordId, pushRoleToDiscord, dashboardUrl }
) {
  // 1. Slash commands
  if (interaction.isChatInputCommand()) {
    const { commandName } = interaction;
    if (!commandName.startsWith('ticket-')) return false;

    const gCfg = getGuildConfig(interaction.guildId);

    if (commandName === 'ticket-panel') {
      await interaction.deferReply({ ephemeral: true });
      const targetCh = interaction.options.getChannel('channel') || interaction.channel;
      const cat = interaction.options.getChannel('category');
      const role = interaction.options.getRole('support_role');
      const staffRolesRaw = interaction.options.getString('staff_roles');
      const ownerRole = interaction.options.getRole('owner_role');
      const logCh = interaction.options.getChannel('log_channel');
      const maxOpen = interaction.options.getInteger('max_open');

      const patch = {};
      if (cat) patch.categoryId = cat.id;
      else if (!gCfg.categoryId && targetCh.parentId) patch.categoryId = targetCh.parentId;
      if (role) patch.supportRoleId = role.id;
      if (staffRolesRaw) patch.supportRoleIds = parseRoleIds(staffRolesRaw);
      if (ownerRole) patch.ownerRoleId = ownerRole.id;
      if (logCh) patch.logChannelId = logCh.id;
      if (maxOpen) patch.maxOpen = maxOpen;
      const saved = setGuildConfig(interaction.guildId, patch);
      const allStaffIds = getStaffRoleIds(saved);
      const { missing } = await resolveAccessIds(interaction.guild, [...allStaffIds, saved.ownerRoleId]);

      const panelEmbed = new EmbedBuilder()
        .setColor(0xf34b3f)
        .setTitle('🎫 RUSHED Support & Access Tickets')
        .setDescription(
          'Select a department below to open a private ticket with the RUSHED Staff team. A quick form will pop up so we can help you faster.\n\n' +
            '• **🎫 Dashboard Access & Role Sync** — Sign-in, `/link` codes, or missing roles\n' +
            '• **🎓 Scout Promotion & Academy Review** — Finished Scout Academy and ready for **Scout**\n' +
            '• **🎮 Game Acquisition / Deal Pitch** — Hot leads, valuations, or dev replies\n' +
            '• **🤝 Studio Branches & Partnerships** — Toaster Productionz, To have Fun!! & partnerships\n' +
            '• **🛠️ General Support & Reports** — Any other questions for Staff\n\n' +
            `*Quick tip: Run \`/sync\` anytime to refresh your role, or sign in at ${dashboardUrl}*`
        )
        .setFooter({ text: 'RUSHED Studio · Advanced Ticket System' });

      const menu = new StringSelectMenuBuilder()
        .setCustomId('ticket_dept_select')
        .setPlaceholder('Choose a department to open a ticket…')
        .addOptions(
          Object.values(DEPARTMENTS).map(d => ({
            label: d.label,
            value: d.id,
            description: d.desc.slice(0, 100),
            emoji: d.emoji,
          }))
        );

      await targetCh.send({
        embeds: [panelEmbed],
        components: [new ActionRowBuilder().addComponents(menu)],
      });

      return interaction.editReply(
        `Ticket panel posted in <#${targetCh.id}>!\n` +
          `• **Category:** ${saved.categoryId ? `<#${saved.categoryId}>` : 'Same as panel channel'}\n` +
          `• **Staff Roles:** ${allStaffIds.length ? allStaffIds.map(id => `<@&${id}>`).join(' ') : 'Admins / Manage Roles'}\n` +
          `• **Owner Escalation Role:** ${saved.ownerRoleId ? `<@&${saved.ownerRoleId}>` : 'Not set (optional)'}\n` +
          `• **Transcript Logs:** ${saved.logChannelId ? `<#${saved.logChannelId}>` : 'Not set (optional)'}\n` +
          `• **Max Open / User:** ${saved.maxOpen}` +
          (missing.length
            ? `\n\n⚠️ Not found in this server, so they won't get ticket access: ${missing.map(id => `\`${id}\``).join(', ')}. Run this command again with the right roles.`
            : '')
      );
    }

    if (commandName === 'ticket-snippet') {
      await interaction.deferReply({ ephemeral: true });
      const sub = interaction.options.getSubcommand();
      const data = loadData();
      if (!data.snippets[interaction.guildId]) data.snippets[interaction.guildId] = {};
      if (sub === 'add') {
        const name = interaction.options.getString('name', true).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        const text = interaction.options.getString('text', true).trim();
        if (!name) return interaction.editReply('Use letters/numbers for the snippet name.');
        data.snippets[interaction.guildId][name] = { label: name, text };
        saveData(data);
        return interaction.editReply(`Saved custom snippet **${name}**! It now appears in the ⚡ Quick-Reply dropdown inside tickets.`);
      }
      if (sub === 'remove') {
        const name = interaction.options.getString('name', true).trim().toLowerCase();
        if (!data.snippets[interaction.guildId][name]) return interaction.editReply(`No custom snippet named \`${name}\`.`);
        delete data.snippets[interaction.guildId][name];
        saveData(data);
        return interaction.editReply(`Deleted custom snippet **${name}**.`);
      }
      const all = getAllSnippets(interaction.guildId);
      return interaction.editReply(
        '**Available Quick-Reply Snippets:**\n' +
          all.map(s => `• ${s.emoji} **${s.label}** (\`${s.key}\`)`).join('\n')
      );
    }

    if (commandName === 'ticket-stats') {
      await interaction.deferReply();
      const data = loadData();
      const openList = Object.values(data.tickets).filter(t => t.guildId === interaction.guildId && !t.closed);
      const closedList = data.closed.filter(t => t.guildId === interaction.guildId);
      const all = [...openList, ...closedList];
      const ratings = data.ratings.filter(r => r.guildId === interaction.guildId);
      const avgStars = ratings.length
        ? (ratings.reduce((s, r) => s + r.stars, 0) / ratings.length).toFixed(2)
        : null;

      const respTimes = all
        .filter(t => t.firstResponseAt && t.createdAt)
        .map(t => new Date(t.firstResponseAt).getTime() - new Date(t.createdAt).getTime())
        .filter(ms => ms > 0);
      const avgResp = respTimes.length ? fmtDuration(respTimes.reduce((a, b) => a + b, 0) / respTimes.length) : '—';

      const resTimes = closedList
        .filter(t => t.closedAt && t.createdAt)
        .map(t => new Date(t.closedAt).getTime() - new Date(t.createdAt).getTime())
        .filter(ms => ms > 0);
      const avgRes = resTimes.length ? fmtDuration(resTimes.reduce((a, b) => a + b, 0) / resTimes.length) : '—';

      const byStaff = new Map();
      for (const t of all) {
        if (t.claimedBy) byStaff.set(t.claimedBy, (byStaff.get(t.claimedBy) || 0) + 1);
      }
      const topStaff = [...byStaff.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([id, n], i) => `**${i + 1}.** <@${id}> — ${n} ticket${n === 1 ? '' : 's'}`)
        .join('\n');

      const byDept = Object.values(DEPARTMENTS)
        .map(d => `${d.emoji} ${d.short}: **${all.filter(t => t.department === d.id).length}**`)
        .join(' · ');

      const emb = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('📊 RUSHED Ticket Analytics & SLA')
        .addFields(
          { name: 'Total Opened', value: String(all.length), inline: true },
          { name: 'Currently Open', value: String(openList.length), inline: true },
          { name: 'Closed', value: String(closedList.length), inline: true },
          { name: 'Avg First Response', value: avgResp, inline: true },
          { name: 'Avg Resolution Time', value: avgRes, inline: true },
          { name: 'CSAT Rating', value: avgStars ? `⭐ **${avgStars}/5** (${ratings.length})` : 'No ratings yet', inline: true },
          { name: 'By Department', value: byDept, inline: false },
          { name: '🏆 Top Staff Handlers', value: topStaff || 'No claimed tickets yet.', inline: false }
        )
        .setTimestamp();
      return interaction.editReply({ embeds: [emb] });
    }

    if (commandName === 'ticket-blacklist') {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser('user', true);
      const reason = interaction.options.getString('reason') || 'No reason provided';
      const data = loadData();
      if (!data.blacklist[interaction.guildId]) data.blacklist[interaction.guildId] = {};
      if (data.blacklist[interaction.guildId][target.id]) {
        delete data.blacklist[interaction.guildId][target.id];
        saveData(data);
        return interaction.editReply(`Removed <@${target.id}> from the ticket blacklist.`);
      }
      data.blacklist[interaction.guildId][target.id] = { reason, by: interaction.user.id, at: new Date().toISOString() };
      saveData(data);
      return interaction.editReply(`Blacklisted <@${target.id}> from opening tickets.\n**Reason:** ${reason}`);
    }

    if (commandName === 'ticket-convert') {
      await interaction.deferReply({ ephemeral: true });
      const data = loadData();
      if (data.tickets[interaction.channelId]) {
        return interaction.editReply('This channel is already a live RUSHED Ticket!');
      }
      const deptKey = interaction.options.getString('department') || 'access';
      const dept = DEPARTMENTS[deptKey] || DEPARTMENTS.access;
      let opener = interaction.options.getUser('opener');
      if (!opener) {
        // Auto-detect non-bot user overwrite on this channel (how Ticket Tool grants opener access)
        const userOverwrite = interaction.channel.permissionOverwrites?.cache?.find(
          ow => ow.type === 1 && ow.id !== interaction.client.user.id
        );
        if (userOverwrite) {
          opener = await interaction.client.users.fetch(userOverwrite.id).catch(() => null);
        }
      }
      if (!opener) opener = interaction.user;

      data.counter = (data.counter || 0) + 1;
      const num = data.counter;
      const safeUser = opener.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'user';
      const newName = `🟡-${dept.short}-${String(num).padStart(3, '0')}-${safeUser}`;
      await interaction.channel.setName(newName).catch(() => {});
      await interaction.channel
        .setTopic(`RUSHED Ticket #${String(num).padStart(3, '0')} · ${dept.label} · Converted from existing ticket · Opener: ${opener.tag} (${opener.id})`)
        .catch(() => {});
      for (const rid of getStaffRoleIds(gCfg)) {
        await interaction.channel.permissionOverwrites
          .edit(rid, {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true,
            AttachFiles: true,
            ManageMessages: true,
          })
          .catch(() => {});
      }

      const ticket = {
        num,
        channelId: interaction.channelId,
        channelName: newName,
        guildId: interaction.guildId,
        userId: opener.id,
        openerName: opener.username,
        openerAvatar: opener.displayAvatarURL({ size: 64 }),
        department: dept.id,
        priority: 'normal',
        answer1: 'Converted from existing ticket',
        answer2: `Converted in-place by ${interaction.user.tag}`,
        claimedBy: null,
        claimedByName: null,
        escalated: false,
        alertedAt: null,
        staffThreadId: null,
        notes: [],
        firstResponseAt: null,
        lastMessageAt: new Date().toISOString(),
        closed: false,
        closeReason: null,
        createdAt: new Date().toISOString(),
        controlMessageId: null,
      };
      const dossier = await fetchSupabaseDossier(supabase, opener.id);
      const controlMsg = await interaction.channel.send({
        content: `🔄 Converted to **RUSHED Ticket #${String(num).padStart(3, '0')}** for <@${opener.id}>!`,
        embeds: [buildTicketEmbed(ticket, dossier)],
        components: buildActiveComponents(ticket, dossier),
      });
      ticket.controlMessageId = controlMsg.id;
      data.tickets[interaction.channelId] = ticket;
      saveData(data);
      await mirrorTicketToSupabase(supabase, ticket);

      // Backfill last 20 human messages into Supabase so Dashboard sees existing conversation
      const recent = await interaction.channel.messages.fetch({ limit: 25 }).catch(() => null);
      if (recent) {
        const hist = [...recent.values()].reverse().filter(m => !m.author?.bot && m.content);
        for (const m of hist) {
          await mirrorMessageToSupabase(supabase, interaction.channelId, {
            authorName: m.author.username,
            authorAvatar: m.author.displayAvatarURL({ size: 64 }),
            isStaff: m.author.id !== opener.id,
            isInternalNote: false,
            content: m.content,
          });
        }
      }
      return interaction.editReply(`Converted this channel into **RUSHED Ticket #${String(num).padStart(3, '0')}** for <@${opener.id}> — it's now live on **Dashboard → Tickets & Forms** too!`);
    }

    // Channel-scoped ticket commands
    const data = loadData();
    const ticket = data.tickets[interaction.channelId];
    if (!ticket) {
      await interaction.reply({ content: 'Run this command inside an active ticket channel.', ephemeral: true });
      return true;
    }

    if (commandName === 'ticket-note') {
      if (!isStaffMember(interaction.member, gCfg)) {
        await interaction.reply({ content: 'Only Staff can add internal ticket notes.', ephemeral: true });
        return true;
      }
      const text = interaction.options.getString('note', true).trim();
      if (!Array.isArray(ticket.notes)) ticket.notes = [];
      ticket.notes.push({ authorId: interaction.user.id, authorTag: interaction.user.tag, text, at: new Date().toISOString() });
      saveData(data);
      await mirrorMessageToSupabase(supabase, interaction.channelId, {
        authorName: interaction.user.username,
        authorAvatar: interaction.user.displayAvatarURL({ size: 64 }),
        isStaff: true,
        isInternalNote: true,
        content: text,
      });
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await interaction.reply({
        content: `🔒 **Private Staff Note saved** (invisible to the user, included in Staff HTML transcripts):\n> ${text}`,
        ephemeral: true,
      });
      return true;
    }

    if (commandName === 'ticket-add') {
      const target = interaction.options.getUser('user', true);
      await interaction.channel.permissionOverwrites.edit(target.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true,
      });
      await interaction.reply(`Added <@${target.id}> to this ticket.`);
      return true;
    }

    if (commandName === 'ticket-remove') {
      const target = interaction.options.getUser('user', true);
      if (target.id === ticket.userId) {
        await interaction.reply({ content: 'You cannot remove the ticket opener. Close the ticket instead.', ephemeral: true });
        return true;
      }
      await interaction.channel.permissionOverwrites.delete(target.id).catch(() => {});
      await interaction.reply(`Removed <@${target.id}> from this ticket.`);
      return true;
    }

    if (commandName === 'ticket-rename') {
      const raw = interaction.options.getString('name', true).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60);
      if (!raw) {
        await interaction.reply({ content: 'Enter a valid name using letters or numbers.', ephemeral: true });
        return true;
      }
      const prio = PRIORITIES[ticket.priority] || PRIORITIES.normal;
      await interaction.channel.setName(`${prio.emoji}-${raw}`);
      await interaction.reply(`Renamed ticket to **#${interaction.channel.name}**.`);
      return true;
    }

    if (commandName === 'ticket-priority') {
      const lvl = interaction.options.getString('level', true);
      const prio = PRIORITIES[lvl] || PRIORITIES.normal;
      ticket.priority = prio.key;
      saveData(data);
      const base = interaction.channel.name.replace(/^[🟢🟡🟠🔴]-/, '');
      await interaction.channel.setName(`${prio.emoji}-${base}`).catch(() => {});
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await interaction.reply(`Priority set to ${prio.emoji} **${prio.label}**.`);
      return true;
    }

    if (commandName === 'ticket-claim') {
      if (!isStaffMember(interaction.member, gCfg)) {
        await interaction.reply({ content: 'Only Staff can claim tickets.', ephemeral: true });
        return true;
      }
      ticket.claimedBy = ticket.claimedBy === interaction.user.id ? null : interaction.user.id;
      saveData(data);
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await interaction.reply(
        ticket.claimedBy ? `✋ Ticket claimed by <@${interaction.user.id}>.` : `↩️ Ticket unclaimed by <@${interaction.user.id}>.`
      );
      return true;
    }

    if (commandName === 'ticket-transfer') {
      if (!isStaffMember(interaction.member, gCfg)) {
        await interaction.reply({ content: 'Only Staff can transfer tickets.', ephemeral: true });
        return true;
      }
      const staff = interaction.options.getUser('staff', true);
      ticket.claimedBy = staff.id;
      saveData(data);
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await interaction.reply(`🔁 Ticket transferred to <@${staff.id}> by <@${interaction.user.id}>.`);
      return true;
    }

    if (commandName === 'ticket-transcript') {
      await interaction.deferReply();
      const staff = isStaffMember(interaction.member, gCfg);
      const { attachment, messageCount } = await generateHtmlTranscript(interaction.channel, ticket, staff);
      await interaction.editReply({
        content: `📄 Exported HTML transcript (**${messageCount}** messages). Download and open it in any browser.`,
        files: [attachment],
      });
      return true;
    }

    if (commandName === 'ticket-close') {
      const reason = interaction.options.getString('reason');
      await interaction.deferReply({ ephemeral: true });
      await lockTicket(interaction.channel, ticket, interaction.user, reason, supabase);
      await interaction.editReply('Ticket locked.');
      return true;
    }

    return true;
  }

  // 2. Department dropdown selected → open Intake Modal
  if (interaction.isStringSelectMenu() && interaction.customId === 'ticket_dept_select') {
    const deptKey = interaction.values[0];
    const dept = DEPARTMENTS[deptKey];
    if (!dept) return true;

    const data = loadData();
    const gCfg = getGuildConfig(interaction.guildId);
    const bl = data.blacklist?.[interaction.guildId]?.[interaction.user.id];
    if (bl) {
      await interaction.reply({
        content: `You are currently restricted from opening tickets.\n**Reason:** ${bl.reason}`,
        ephemeral: true,
      });
      return true;
    }
    const userOpen = Object.values(data.tickets).filter(
      t => t.guildId === interaction.guildId && t.userId === interaction.user.id && !t.closed
    );
    if (userOpen.length >= (gCfg.maxOpen || 2)) {
      await interaction.reply({
        content: `You already have **${userOpen.length}** open ticket${userOpen.length === 1 ? '' : 's'}: ${userOpen.map(t => `<#${t.channelId}>`).join(', ')}. Close one before opening another.`,
        ephemeral: true,
      });
      return true;
    }

    const modal = new ModalBuilder()
      .setCustomId(`ticket_modal:${dept.id}`)
      .setTitle(`${dept.emoji} ${dept.label}`.slice(0, 45));

    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('q1').setLabel(dept.q1.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(150)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('q2').setLabel(dept.q2.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('prio').setLabel('Urgency (low / normal / high)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('normal').setMaxLength(12)
      )
    );

    await interaction.showModal(modal);
    return true;
  }

  // 2b. Staff Quick-Reply Snippet selected inside a ticket
  if (interaction.isStringSelectMenu() && interaction.customId === 'ticket_snippet_select') {
    const gCfg = getGuildConfig(interaction.guildId);
    if (!isStaffMember(interaction.member, gCfg)) {
      await interaction.reply({ content: 'Only Staff can send quick-reply snippets.', ephemeral: true });
      return true;
    }
    const val = interaction.values[0];
    const all = getAllSnippets(interaction.guildId);
    const hit = all.find(s => s.key === val);
    if (!hit) {
      await interaction.reply({ content: 'Snippet not found.', ephemeral: true });
      return true;
    }
    const emb = new EmbedBuilder()
      .setColor(0x5865f2)
      .setAuthor({ name: `${interaction.user.username} · Quick Guide`, iconURL: interaction.user.displayAvatarURL({ size: 64 }) })
      .setDescription(hit.text);
    await interaction.reply({ embeds: [emb] });
    return true;
  }

  // 3. Intake Modal submitted → create private ticket channel + live Supabase dossier
  if (interaction.isModalSubmit() && interaction.customId.startsWith('ticket_modal:')) {
    await interaction.deferReply({ ephemeral: true });
    const deptKey = interaction.customId.split(':')[1];
    const dept = DEPARTMENTS[deptKey] || DEPARTMENTS.support;
    const answer1 = interaction.fields.getTextInputValue('q1').trim();
    const answer2 = interaction.fields.getTextInputValue('q2').trim();
    const rawPrio = (interaction.fields.getTextInputValue('prio') || 'normal').trim().toLowerCase();
    const prio = PRIORITIES[rawPrio] || PRIORITIES.normal;

    const gCfg = getGuildConfig(interaction.guildId);
    const data = loadData();
    data.counter = (data.counter || 0) + 1;
    const num = data.counter;
    const safeUser = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'user';
    const chanName = `${prio.emoji}-${dept.short}-${String(num).padStart(3, '0')}-${safeUser}`;

    const overwrites = [
      { id: interaction.guild.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: interaction.user.id,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
        ],
      },
      {
        id: interaction.client.user.id,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageThreads,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
        ],
      },
    ];
    const staffRoleIds = getStaffRoleIds(gCfg);
    const access = await resolveAccessIds(interaction.guild, [...staffRoleIds, gCfg.ownerRoleId]);
    if (access.missing.length) {
      console.warn(
        `[Tickets] Skipping staff/owner IDs not found in ${interaction.guild.name}: ${access.missing.join(', ')}. Re-run /ticket-panel to fix.`
      );
    }
    for (const id of [...access.roles, ...access.members]) {
      overwrites.push({
        id,
        type: access.roles.includes(id) ? OverwriteType.Role : OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.ManageMessages,
        ],
      });
    }

    let channel;
    try {
      channel = await interaction.guild.channels.create({
        name: chanName,
        type: ChannelType.GuildText,
        parent: gCfg.categoryId || interaction.channel?.parentId || null,
        topic: `RUSHED Ticket #${String(num).padStart(3, '0')} · ${dept.label} · Opener: ${interaction.user.tag} (${interaction.user.id})`,
        permissionOverwrites: overwrites,
      });
    } catch (err) {
      return interaction.editReply(
        err.code === 50013 || err.code === 50001
          ? 'Could not create ticket channel: the bot needs **Manage Channels** and **Manage Roles**, and access to the ticket category.'
          : `Could not create ticket channel: ${err.message}`
      );
    }

    const ticket = {
      num,
      channelId: channel.id,
      channelName: chanName,
      guildId: interaction.guildId,
      userId: interaction.user.id,
      openerName: interaction.user.username,
      openerAvatar: interaction.user.displayAvatarURL({ size: 64 }),
      department: dept.id,
      priority: prio.key,
      answer1,
      answer2,
      claimedBy: null,
      claimedByName: null,
      escalated: false,
      alertedAt: null,
      staffThreadId: null,
      notes: [],
      firstResponseAt: null,
      lastMessageAt: new Date().toISOString(),
      closed: false,
      closeReason: null,
      createdAt: new Date().toISOString(),
      controlMessageId: null,
    };

    const dossier = await fetchSupabaseDossier(supabase, interaction.user.id);
    const staffPings = staffRoleIds
      .filter(id => !access.missing.includes(id))
      .map(id => (access.roles.includes(id) ? `<@&${id}>` : `<@${id}>`))
      .join(' ');
    const mentionLine = staffPings ? `<@${interaction.user.id}> ${staffPings}` : `<@${interaction.user.id}>`;
    const controlMsg = await channel.send({
      content: mentionLine,
      embeds: [buildTicketEmbed(ticket, dossier)],
      components: buildActiveComponents(ticket, dossier),
    });
    ticket.controlMessageId = controlMsg.id;
    data.tickets[channel.id] = ticket;
    saveData(data);
    await mirrorTicketToSupabase(supabase, ticket);

    return interaction.editReply(`Your ticket is open: <#${channel.id}>`);
  }

  // 4. Close Reason Modal submitted
  if (interaction.isModalSubmit() && interaction.customId === 'ticket_close_modal') {
    await interaction.deferReply({ ephemeral: true });
    const reason = interaction.fields.getTextInputValue('reason').trim();
    const data = loadData();
    const ticket = data.tickets[interaction.channelId];
    if (!ticket) return interaction.editReply('This channel is not an active ticket.');
    await lockTicket(interaction.channel, ticket, interaction.user, reason, supabase);
    return interaction.editReply('Ticket locked.');
  }

  // 5. Buttons
  if (interaction.isButton()) {
    const { customId } = interaction;

    // DM 5-star CSAT rating
    if (customId.startsWith('ticket_rate:')) {
      const [, guildId, ticketNum, staffId, starsStr] = customId.split(':');
      const stars = Number(starsStr);
      const data = loadData();
      if (data.ratings.some(r => r.guildId === guildId && r.ticketNum === Number(ticketNum))) {
        await interaction.reply({ content: 'You already rated this ticket — thank you!', ephemeral: true });
        return true;
      }
      data.ratings.push({
        guildId,
        ticketNum: Number(ticketNum),
        userId: interaction.user.id,
        staffId: staffId === 'none' ? null : staffId,
        stars,
        at: new Date().toISOString(),
      });
      saveData(data);
      await interaction.update({
        content: `Thanks for rating Ticket **#${String(ticketNum).padStart(3, '0')}**: ${'⭐'.repeat(stars)} (${stars}/5)!`,
        components: [],
      });
      const gCfg = getGuildConfig(guildId);
      if (gCfg.logChannelId) {
        const logCh = await interaction.client.channels.fetch(gCfg.logChannelId).catch(() => null);
        if (logCh?.isTextBased()) {
          await logCh.send(
            `⭐ **Feedback for Ticket #${String(ticketNum).padStart(3, '0')}:** ${'⭐'.repeat(stars)} (**${stars}/5**) from <@${interaction.user.id}>${staffId !== 'none' ? ` (handled by <@${staffId}>)` : ''}`
          );
        }
      }
      return true;
    }

    if (!customId.startsWith('ticket_')) return false;

    const data = loadData();
    const ticket = data.tickets[interaction.channelId];
    if (!ticket) {
      await interaction.reply({ content: 'Ticket record not found for this channel.', ephemeral: true });
      return true;
    }
    const gCfg = getGuildConfig(interaction.guildId);
    const staff = isStaffMember(interaction.member, gCfg);

    if (customId === 'ticket_claim') {
      if (!staff) return interaction.reply({ content: 'Only Staff can claim tickets.', ephemeral: true });
      ticket.claimedBy = ticket.claimedBy === interaction.user.id ? null : interaction.user.id;
      ticket.claimedByName = ticket.claimedBy ? interaction.user.username : null;
      if (!ticket.firstResponseAt) ticket.firstResponseAt = new Date().toISOString();
      saveData(data);
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await mirrorTicketToSupabase(supabase, ticket);
      await interaction.reply(
        ticket.claimedBy ? `✋ Ticket claimed by <@${interaction.user.id}>.` : `↩️ Ticket unclaimed by <@${interaction.user.id}>.`
      );
      return true;
    }

    if (customId === 'ticket_priority') {
      if (!staff) return interaction.reply({ content: 'Only Staff can change ticket priority.', ephemeral: true });
      const cur = PRIORITIES[ticket.priority] || PRIORITIES.normal;
      const next = PRIORITIES[cur.next];
      ticket.priority = next.key;
      saveData(data);
      const base = interaction.channel.name.replace(/^[🟢🟡🟠🔴]-/, '');
      await interaction.channel.setName(`${next.emoji}-${base}`).catch(() => {});
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await interaction.reply({ content: `Priority updated to ${next.emoji} **${next.label}**.`, ephemeral: true });
      return true;
    }

    if (customId === 'ticket_escalate') {
      if (!staff) return interaction.reply({ content: 'Only Staff can escalate tickets.', ephemeral: true });
      ticket.escalated = true;
      ticket.priority = 'urgent';
      saveData(data);
      const base = interaction.channel.name.replace(/^[🟢🟡🟠🔴]-(escalated-)?/, '');
      await interaction.channel.setName(`🔴-escalated-${base}`.slice(0, 95)).catch(() => {});
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      const ping = gCfg.ownerRoleId ? `<@&${gCfg.ownerRoleId}> ` : '';
      await interaction.reply(`🚨 ${ping}Ticket escalated to Owners / Management by <@${interaction.user.id}>!`);
      return true;
    }

    if (customId === 'ticket_alert') {
      if (!staff) return interaction.reply({ content: 'Only Staff can send a 24h inactivity nudge.', ephemeral: true });
      ticket.alertedAt = new Date().toISOString();
      saveData(data);
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await interaction.reply(
        `🔔 <@${ticket.userId}> — Staff are waiting for your reply! If there is no response within **24 hours**, this ticket will auto-close.`
      );
      return true;
    }

    if (customId === 'ticket_staff_thread') {
      if (!staff) return interaction.reply({ content: 'Only Staff can open a private Staff discussion thread.', ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      try {
        const thread = await interaction.channel.threads.create({
          name: `staff-notes-${String(ticket.num).padStart(3, '0')}`,
          type: ChannelType.PrivateThread,
          invitable: false,
          reason: `Private staff discussion for Ticket #${ticket.num}`,
        });
        await thread.members.add(interaction.user.id).catch(() => {});
        await thread.send(
          `🧵 **Private Staff Thread for Ticket #${String(ticket.num).padStart(3, '0')}**\nThe ticket opener cannot see this thread. Mention other Staff/Owners to invite them in.`
        );
        ticket.staffThreadId = thread.id;
        saveData(data);
        await refreshTicketControlMessage(interaction.channel, ticket, supabase);
        return interaction.editReply(`Private Staff thread created: <#${thread.id}>`);
      } catch (err) {
        return interaction.editReply(`Could not create private thread (make sure the bot has **Create Private Threads** permission): ${err.message}`);
      }
    }

    if (customId === 'ticket_promote_scout') {
      if (!staff) return interaction.reply({ content: 'Only Staff can promote trainees to Scout.', ephemeral: true });
      await interaction.deferReply();
      const { data: prof } = await supabase
        .from('profiles')
        .select('id,username,discord_id,role,status')
        .eq('discord_id', ticket.userId)
        .maybeSingle();
      if (!prof) {
        return interaction.editReply(`<@${ticket.userId}> hasn't linked their Discord account to the dashboard yet.`);
      }
      if (['founder', 'co_founder', 'management', 'scout_lead', 'scout'].includes(prof.role) && prof.status === 'approved') {
        return interaction.editReply(`<@${ticket.userId}> is already **${ROLE_LABELS[prof.role] || prof.role}** on the dashboard!`);
      }
      await supabase
        .from('profiles')
        .update({ role: 'scout', status: 'approved', approved_at: new Date().toISOString() })
        .eq('id', prof.id);
      await supabase.from('activity').insert({
        who: prof.id,
        text: `promoted to Scout from Ticket #${String(ticket.num).padStart(3, '0')} by ${interaction.user.username}`,
      });
      if (pushRoleToDiscord) {
        await pushRoleToDiscord({ ...prof, role: 'scout', status: 'approved' });
      }
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      const emb = new EmbedBuilder()
        .setColor(0x2fb46c)
        .setTitle('🎉 Promoted to Official RUSHED Scout!')
        .setDescription(
          `<@${ticket.userId}> (**${prof.username}**) has been promoted to **Scout** by <@${interaction.user.id}>!\n\n` +
            `• **Discord & Website roles** have both been updated.\n` +
            `• Refresh the dashboard (${dashboardUrl}) to unlock **Submit a Game**, **Review Queue**, and **Dev Outreach**!`
        );
      return interaction.editReply({ embeds: [emb] });
    }

    if (customId === 'ticket_sync_user') {
      await interaction.deferReply({ ephemeral: true });
      const res = await syncByDiscordId(ticket.userId);
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      if (!res) {
        return interaction.editReply(`<@${ticket.userId}> hasn't linked their Discord to the dashboard yet.`);
      }
      return interaction.editReply(
        `Synced <@${ticket.userId}>! Dashboard role: **${ROLE_LABELS[res.role] || res.role}** · status: \`${res.status}\`.`
      );
    }

    if (customId === 'ticket_close_btn') {
      const modal = new ModalBuilder().setCustomId('ticket_close_modal').setTitle('Close Ticket');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('reason')
            .setLabel('Close reason (optional)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setPlaceholder('e.g. Role synced / Promoted to Scout / Resolved')
            .setMaxLength(200)
        )
      );
      await interaction.showModal(modal);
      return true;
    }

    if (customId === 'ticket_reopen') {
      if (!staff) return interaction.reply({ content: 'Only Staff can reopen tickets.', ephemeral: true });
      ticket.closed = false;
      ticket.closeReason = null;
      saveData(data);
      await interaction.channel.permissionOverwrites.edit(ticket.userId, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true,
      }).catch(() => {});
      await refreshTicketControlMessage(interaction.channel, ticket, supabase);
      await interaction.reply(`🔓 Ticket reopened by <@${interaction.user.id}>.`);
      return true;
    }

    if (customId === 'ticket_transcript') {
      await interaction.deferReply();
      const { attachment, messageCount } = await generateHtmlTranscript(interaction.channel, ticket, staff);
      await interaction.editReply({
        content: `📄 HTML Transcript ready (**${messageCount}** messages).`,
        files: [attachment],
      });
      return true;
    }

    if (customId === 'ticket_delete') {
      if (!staff) return interaction.reply({ content: 'Only Staff can delete tickets.', ephemeral: true });
      await interaction.reply('📄 Saving HTML transcript & deleting ticket in 5 seconds…');
      const staffTranscript = await generateHtmlTranscript(interaction.channel, ticket, true);
      const userTranscript = await generateHtmlTranscript(interaction.channel, ticket, false);
      const dept = DEPARTMENTS[ticket.department] || DEPARTMENTS.support;

      if (gCfg.logChannelId) {
        const logCh = await interaction.client.channels.fetch(gCfg.logChannelId).catch(() => null);
        if (logCh?.isTextBased()) {
          const logEmbed = new EmbedBuilder()
            .setColor(0xf34b3f)
            .setTitle(`Ticket #${String(ticket.num).padStart(3, '0')} Closed · ${dept.label}`)
            .addFields(
              { name: 'Opener', value: `<@${ticket.userId}>`, inline: true },
              { name: 'Claimed By', value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Unclaimed', inline: true },
              { name: 'Deleted By', value: `<@${interaction.user.id}>`, inline: true },
              { name: 'Messages', value: String(staffTranscript.messageCount), inline: true },
              { name: 'Staff Notes', value: String(ticket.notes?.length || 0), inline: true },
              { name: 'Reason', value: ticket.closeReason || 'None', inline: false }
            )
            .setTimestamp();
          await logCh.send({ embeds: [logEmbed], files: [staffTranscript.attachment] }).catch(() => {});
        }
      }

      try {
        const opener = await interaction.client.users.fetch(ticket.userId);
        const rateRow = new ActionRowBuilder().addComponents(
          ...[1, 2, 3, 4, 5].map(n =>
            new ButtonBuilder()
              .setCustomId(`ticket_rate:${ticket.guildId}:${ticket.num}:${ticket.claimedBy || 'none'}:${n}`)
              .setLabel(`${n} ⭐`)
              .setStyle(n >= 4 ? ButtonStyle.Success : ButtonStyle.Secondary)
          )
        );
        await opener.send({
          content: `Your RUSHED ticket **#${String(ticket.num).padStart(3, '0')}** (${dept.label}) was closed.${ticket.closeReason ? `\n**Reason:** ${ticket.closeReason}` : ''}\nYour HTML transcript is attached below. How was your support experience?`,
          files: [userTranscript.attachment],
          components: [rateRow],
        });
      } catch {}

      data.closed.push({
        num: ticket.num,
        guildId: ticket.guildId,
        userId: ticket.userId,
        department: ticket.department,
        claimedBy: ticket.claimedBy,
        closedBy: interaction.user.id,
        firstResponseAt: ticket.firstResponseAt,
        createdAt: ticket.createdAt,
        closedAt: new Date().toISOString(),
      });
      delete data.tickets[interaction.channelId];
      saveData(data);
      await mirrorTicketToSupabase(supabase, ticket, { deleted: true });

      setTimeout(() => {
        interaction.channel.delete(`RUSHED Ticket #${ticket.num} deleted by ${interaction.user.tag}`).catch(() => {});
      }, 5000);
      return true;
    }

    return true;
  }

  return false;
}
