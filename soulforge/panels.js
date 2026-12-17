// Soulforge bot — the panel posted in each private VC's chat
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from 'discord.js';

const COLOR = 0x8b5cf6;

const button = (id, label, emoji, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(`sf:${id}`).setLabel(label).setEmoji(emoji).setStyle(style);
const row = (...items) => new ActionRowBuilder().addComponents(...items);

// The ID changes on every refresh, which makes Discord clear the last choice so it can be picked again
const menu = (id, placeholder, options) =>
  row(
    new StringSelectMenuBuilder()
      .setCustomId(`sf:menu-${id}:${Date.now().toString(36)}`)
      .setPlaceholder(placeholder)
      .addOptions(options.map(([value, emoji, label, description]) => ({ value, emoji, label, description })))
  );

export function panel(room, userLimit) {
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('🎙️ Your Private VC')
    .setDescription(
      `This is <@${room.ownerId}>'s voice channel. It deletes itself when everyone leaves.\n` +
        'Use the dropdowns below to control it.'
    )
    .addFields(
      { name: 'Who can join', value: room.locked ? '🔒 Invited only' : '🔓 Anyone', inline: true },
      { name: 'Visibility', value: room.hidden ? '🙈 Hidden' : '👁️ Visible', inline: true },
      { name: 'Member limit', value: userLimit ? String(userLimit) : 'No limit', inline: true }
    )
    .setFooter({ text: 'Soulforge · Kicks and bans only affect this VC, not the server' });
  return {
    embeds: [embed],
    components: [
      menu('settings', '⚙️ VC Settings', [
        ['rename', '✏️', 'Rename', 'Change the name of this VC'],
        ['limit', '👥', 'Member limit', 'Set how many people can join'],
        ['transfer', '🔁', 'Transfer', 'Give this VC to someone else in it'],
        ['claim', '👑', 'Claim', 'Take over if the owner has left'],
        ['delete', '🗑️', 'Delete VC', 'Close this VC now'],
      ]),
      menu('permissions', '🛡️ Permissions', [
        room.locked
          ? ['lock', '🔓', 'Unlock', 'Let anyone join']
          : ['lock', '🔒', 'Lock', 'Only invited people can join'],
        room.hidden
          ? ['hide', '👁️', 'Show', 'Let everyone see this VC']
          : ['hide', '🙈', 'Hide', 'Hide this VC from everyone else'],
        ['invite', '➕', 'Invite', 'Let someone in, even when locked or hidden'],
        ['kick', '👢', 'Kick', 'Remove anyone from this VC, even staff'],
        ['ban', '🔨', 'Ban', 'Remove someone and stop them rejoining'],
        ['unban', '🕊️', 'Unban', 'Let a banned person back in'],
      ]),
    ],
  };
}

// Pick from a fixed list (people in the VC, or people who are banned)
export const listPicker = (id, placeholder, options, max = 1) =>
  row(
    new StringSelectMenuBuilder()
      .setCustomId(`sf:${id}`)
      .setPlaceholder(placeholder)
      .setMinValues(1)
      .setMaxValues(Math.min(max, options.length))
      .addOptions(options)
  );

// Pick anyone in the server
export const userPicker = (id, placeholder) =>
  row(new UserSelectMenuBuilder().setCustomId(`sf:${id}`).setPlaceholder(placeholder).setMinValues(1).setMaxValues(5));

export const confirmDelete = () => row(button('delete-yes', 'Yes, delete it', '🗑️', ButtonStyle.Danger));

const modal = (id, title, label, input) =>
  new ModalBuilder()
    .setCustomId(`sf:${id}`)
    .setTitle(title)
    .addComponents(row(input.setCustomId('value').setLabel(label).setStyle(TextInputStyle.Short).setRequired(true)));

export const renameModal = name =>
  modal('rename-do', 'Rename your VC', 'New name', new TextInputBuilder().setMinLength(1).setMaxLength(100).setValue(name));
export const limitModal = limit =>
  modal('limit-do', 'Set the member limit', 'How many people? (0 = no limit)', new TextInputBuilder().setMaxLength(2).setValue(String(limit)));
