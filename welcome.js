// RUSHED Multi-Server Welcome System
// Works independently in every server the bot is added to (e.g. RUSHED Staff/Scouting + Public Community Server).
// Styled cleanly after the classic Rushed Studio welcome embed.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChannelType, EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WELCOME_FILE = join(__dirname, 'welcome-config.json');

function loadWelcomeConfig() {
  try {
    if (!existsSync(WELCOME_FILE)) return { guilds: {} };
    const parsed = JSON.parse(readFileSync(WELCOME_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? { guilds: {}, ...parsed } : { guilds: {} };
  } catch {
    return { guilds: {} };
  }
}

function saveWelcomeConfig(cfg) {
  try {
    writeFileSync(WELCOME_FILE, JSON.stringify(cfg, null, 2));
  } catch (err) {
    console.warn('[Welcome] Could not save welcome-config.json:', err.message);
  }
}

function parseColor(raw) {
  const clean = String(raw || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) return parseInt(clean, 16);
  return 0x5865f2;
}

function fillPlaceholders(template, member) {
  const guildName = member.guild?.name || 'Rushed';
  const count = member.guild?.memberCount ?? '';
  return String(template || '')
    .replace(/\\n/g, '\n')
    .replace(/\{user\}/gi, `<@${member.id}>`)
    .replace(/\{username\}/gi, member.user?.username || 'Member')
    .replace(/\{server\}/gi, guildName)
    .replace(/\{count\}/gi, String(count));
}

export function buildWelcomeEmbed(member, gCfg = {}) {
  const title = fillPlaceholders(gCfg.title || 'Welcome to {server}', member);
  const desc = fillPlaceholders(
    gCfg.message || "Welcome {user} to **{server}**.\n\nWe're glad to have you here.",
    member
  );
  const footer = fillPlaceholders(gCfg.footer || 'Rushed Studio', member);
  const avatar = member.user?.displayAvatarURL?.({ size: 256, extension: 'png' });

  const emb = new EmbedBuilder()
    .setColor(parseColor(gCfg.color))
    .setTitle(title.slice(0, 256))
    .setDescription(desc.slice(0, 4000))
    .setFooter({ text: footer.slice(0, 200) });

  if (avatar) emb.setThumbnail(avatar);
  return emb;
}

export const welcomeCommands = [
  new SlashCommandBuilder()
    .setName('welcome-setup')
    .setDescription('Set up automatic welcome embeds for this server (works in any server!)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o =>
      o
        .setName('channel')
        .setDescription('Channel where welcome cards are posted (defaults to here)')
        .addChannelTypes(ChannelType.GuildText)
    )
    .addStringOption(o =>
      o
        .setName('title')
        .setDescription('Embed title (default: "Welcome to {server}")')
    )
    .addStringOption(o =>
      o
        .setName('message')
        .setDescription('Message text — supports {user}, {server}, {count}, \\n')
    )
    .addStringOption(o =>
      o
        .setName('footer')
        .setDescription('Footer text (default: "Rushed Studio")')
    )
    .addStringOption(o =>
      o
        .setName('color')
        .setDescription('Hex color (default: #5865F2)')
    )
    .addRoleOption(o =>
      o
        .setName('autorole')
        .setDescription('Optional role automatically given to new members on join')
    ),
  new SlashCommandBuilder()
    .setName('welcome-test')
    .setDescription('Send a test welcome embed right now to preview how it looks')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder()
    .setName('welcome-disable')
    .setDescription('Disable welcome messages in this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
].map(c => c.toJSON());

export async function handleWelcomeMember(member) {
  if (!member?.guild) return;
  const cfg = loadWelcomeConfig();
  const gCfg = cfg.guilds[member.guild.id];
  if (!gCfg || !gCfg.enabled || !gCfg.channelId) return;

  // Optional auto-role on join
  if (gCfg.autoRoleId && !member.user?.bot) {
    try {
      const role = member.guild.roles.cache.get(gCfg.autoRoleId) || (await member.guild.roles.fetch(gCfg.autoRoleId));
      if (role) await member.roles.add(role, 'RUSHED Welcome Auto-Role');
    } catch (err) {
      console.warn(`[Welcome] Could not assign auto-role in ${member.guild.name}:`, err.message);
    }
  }

  try {
    const ch = member.guild.channels.cache.get(gCfg.channelId) || (await member.guild.channels.fetch(gCfg.channelId));
    if (!ch || !ch.isTextBased()) return;
    await ch.send({ embeds: [buildWelcomeEmbed(member, gCfg)] });
  } catch (err) {
    console.warn(`[Welcome] Failed posting welcome in ${member.guild.name}:`, err.message);
  }
}

export async function handleWelcomeInteraction(interaction) {
  if (!interaction.isChatInputCommand()) return false;
  const { commandName } = interaction;
  if (!commandName.startsWith('welcome-')) return false;

  const cfg = loadWelcomeConfig();

  if (commandName === 'welcome-setup') {
    await interaction.deferReply({ ephemeral: true });
    const targetCh = interaction.options.getChannel('channel') || interaction.channel;
    const prev = cfg.guilds[interaction.guildId] || {};
    const title = interaction.options.getString('title');
    const message = interaction.options.getString('message');
    const footer = interaction.options.getString('footer');
    const color = interaction.options.getString('color');
    const autoRole = interaction.options.getRole('autorole');

    const next = {
      enabled: true,
      channelId: targetCh.id,
      title: title !== null ? title : prev.title || 'Welcome to {server}',
      message: message !== null ? message : prev.message || "Welcome {user} to **{server}**.\n\nWe're glad to have you here.",
      footer: footer !== null ? footer : prev.footer || 'Rushed Studio',
      color: color !== null ? color : prev.color || '#5865F2',
      autoRoleId: autoRole ? autoRole.id : prev.autoRoleId || null,
    };
    cfg.guilds[interaction.guildId] = next;
    saveWelcomeConfig(cfg);

    const preview = buildWelcomeEmbed(interaction.member, next);
    return interaction.editReply({
      content:
        `Welcome messages enabled for **${interaction.guild.name}** in <#${targetCh.id}>!` +
        (next.autoRoleId ? `\n• **Auto-Role on join:** <@&${next.autoRoleId}>` : '') +
        '\n\nPreview below (run `/welcome-test` anytime to post a live test in the channel):',
      embeds: [preview],
    });
  }

  if (commandName === 'welcome-test') {
    await interaction.deferReply({ ephemeral: true });
    const gCfg = cfg.guilds[interaction.guildId];
    if (!gCfg || !gCfg.channelId) {
      return interaction.editReply('Run `/welcome-setup` first to pick a welcome channel for this server.');
    }
    const ch = interaction.guild.channels.cache.get(gCfg.channelId) || (await interaction.guild.channels.fetch(gCfg.channelId).catch(() => null));
    if (!ch || !ch.isTextBased()) {
      return interaction.editReply('Could not access the configured welcome channel. Run `/welcome-setup` again.');
    }
    await ch.send({ embeds: [buildWelcomeEmbed(interaction.member, gCfg)] });
    return interaction.editReply(`Sent a live test welcome card in <#${ch.id}>!`);
  }

  if (commandName === 'welcome-disable') {
    await interaction.deferReply({ ephemeral: true });
    if (cfg.guilds[interaction.guildId]) {
      cfg.guilds[interaction.guildId].enabled = false;
      saveWelcomeConfig(cfg);
    }
    return interaction.editReply('Welcome messages disabled for this server. Run `/welcome-setup` anytime to re-enable.');
  }

  return false;
}
