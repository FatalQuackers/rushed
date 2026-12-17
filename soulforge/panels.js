// Soulforge bot — the two panels posted in each private VC's chat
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

export function settingsPanel(room, userLimit) {
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('⚙️ VC Settings')
    .setDescription(`This is <@${room.ownerId}>'s voice channel. It deletes itself when everyone leaves.`)
    .addFields(
      { name: 'Who can join', value: room.locked ? '🔒 Invited only' : '🔓 Anyone', inline: true },
      { name: 'Visibility', value: room.hidden ? '🙈 Hidden' : '👁️ Visible', inline: true },
      { name: 'Member limit', value: userLimit ? String(userLimit) : 'No limit', inline: true }
    )
    .setFooter({ text: 'Soulforge · Claim works if the owner has left' });
  return {
    embeds: [embed],
    components: [
      row(
        room.locked ? button('lock', 'Unlock', '🔓') : button('lock', 'Lock', '🔒'),
        room.hidden ? button('hide', 'Show', '👁️') : button('hide', 'Hide', '🙈'),
        button('rename', 'Rename', '✏️'),
        button('limit', 'Limit', '👥'),
        button('invite', 'Invite', '➕', ButtonStyle.Success)
      ),
      row(
        button('transfer', 'Transfer', '🔁'),
        button('claim', 'Claim', '👑'),
        button('delete', 'Delete VC', '🗑️', ButtonStyle.Danger)
      ),
    ],
  };
}

export function membersPanel() {
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('🛡️ Kick & Ban')
    .setDescription(
      '**Kick** removes someone from this VC. They can rejoin unless it is locked.\n' +
        '**Ban** removes someone and stops them joining this VC again.\n' +
        '**Unban** lets a banned person back in.\n\n' +
        'This only affects this VC, not the server.'
    )
    .setFooter({ text: 'Soulforge' });
  return {
    embeds: [embed],
    components: [
      row(
        button('kick', 'Kick', '👢'),
        button('ban', 'Ban', '🔨', ButtonStyle.Danger),
        button('unban', 'Unban', '🕊️', ButtonStyle.Success)
      ),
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
