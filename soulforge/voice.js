// Soulforge bot — join-to-create private voice channels
import { ChannelType, MessageFlags, PermissionFlagsBits as P, SlashCommandBuilder, InteractionContextType } from 'discord.js';
import { data, save } from './store.js';
import { REQUIRED, buildOverwrites, isStaff, permNames, snapshot, uncopyableDenies } from './permissions.js';
import { confirmDelete, limitModal, listPicker, panel, renameModal, userPicker } from './panels.js';

const CREATE_COOLDOWN = 5_000;
const RENAME_WINDOW = 10 * 60_000; // Discord allows 2 renames per channel every 10 minutes
const UNKNOWN_CHANNEL = 10003;

const creating = new Set();
const lastCreated = new Map();
const renames = new Map();
const queues = new Map();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const mentions = ids => ids.map(id => `<@${id}>`).join(', ');
const warn = (what, err) => console.warn(`[Soulforge] ${what}:`, err.message);

// Runs changes to one room in order, so quick double-clicks can't undo each other
function inOrder(roomId, fn) {
  const run = (queues.get(roomId) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  queues.set(roomId, tail);
  tail.then(() => queues.get(roomId) === tail && queues.delete(roomId));
  return run;
}

// Based on voice states so it's right even if a member isn't cached
const statesIn = (guild, channelId) => [...guild.voiceStates.cache.values()].filter(s => s.channelId === channelId);
const peopleIn = (guild, channelId) => statesIn(guild, channelId).filter(s => !s.member?.user.bot);

export const voiceCommands = [
  new SlashCommandBuilder()
    .setName('vc-setup')
    .setDescription('Set up the "join to create" voice channel')
    .setDefaultMemberPermissions(P.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addChannelOption(o =>
      o.setName('category').setDescription('Category to create it in').addChannelTypes(ChannelType.GuildCategory)
    )
    .addChannelOption(o =>
      o.setName('channel').setDescription('Use an existing voice channel instead').addChannelTypes(ChannelType.GuildVoice)
    )
    .addBooleanOption(o => o.setName('start_locked').setDescription('New VCs start locked, invited people only (default: off)')),
  new SlashCommandBuilder()
    .setName('vc-disable')
    .setDescription('Turn off "join to create" (VCs already open keep working)')
    .setDefaultMemberPermissions(P.ManageGuild)
    .setContexts(InteractionContextType.Guild),
  new SlashCommandBuilder()
    .setName('vc-panel')
    .setDescription('Post the control panel again in your private VC')
    .setContexts(InteractionContextType.Guild),
].map(c => c.toJSON());

// ---------- Creating and deleting rooms ----------

async function postPanel(channel, room) {
  const message = await channel.send({
    content: `<@${room.ownerId}>`,
    allowedMentions: { users: [room.ownerId] },
    ...panel(room, channel.userLimit),
  });
  data.rooms[channel.id].panelId = message.id;
  save();
}

async function createRoom(member, lobby) {
  const guild = lobby.guild;
  const room = {
    guildId: guild.id,
    ownerId: member.id,
    base: snapshot(lobby),
    locked: !!data.guilds[guild.id].startLocked,
    hidden: false,
    banned: [],
    permitted: [],
    panelId: null,
  };
  const channel = await guild.channels.create({
    name: `${member.displayName}'s VC`.slice(0, 100),
    type: ChannelType.GuildVoice,
    parent: lobby.parentId,
    permissionOverwrites: buildOverwrites(guild, room),
    reason: `Private VC for ${member.user.tag}`,
  });
  data.rooms[channel.id] = room;
  save();
  lastCreated.set(`${guild.id}:${member.id}`, Date.now());
  try {
    await member.voice.setChannel(channel);
  } catch (err) {
    await deleteRoom(guild, channel.id);
    // Fine if they just left before the room was ready, otherwise it's a real problem
    if (guild.voiceStates.cache.get(member.id)?.channelId === lobby.id) throw err;
    return;
  }
  await postPanel(channel, room).catch(err => warn('Could not post the panel', err));
}

async function deleteRoom(guild, roomId) {
  try {
    await guild.channels.delete(roomId, 'Private VC closed');
  } catch (err) {
    if (err.code !== UNKNOWN_CHANNEL) return warn('Could not delete an empty VC', err);
  }
  delete data.rooms[roomId];
  renames.delete(roomId);
  save();
}

async function closeIfEmpty(guild, roomId) {
  if (!data.rooms[roomId]) return;
  await inOrder(roomId, async () => {
    if (data.rooms[roomId] && !peopleIn(guild, roomId).length) await deleteRoom(guild, roomId);
  });
}

async function onLobbyJoin(guild, userId) {
  const key = `${guild.id}:${userId}`;
  if (creating.has(key)) return;
  creating.add(key);
  const lobbyId = data.guilds[guild.id]?.lobbyId;
  const stillWaiting = () => guild.voiceStates.cache.get(userId)?.channelId === lobbyId;
  try {
    const wait = (lastCreated.get(key) || 0) + CREATE_COOLDOWN - Date.now();
    if (wait > 0) await sleep(wait);
    if (!stillWaiting()) return;

    const member = await guild.members.fetch(userId);
    if (member.user.bot) return;
    // Already own a VC? Go back to it instead of making a second one
    const owned = Object.keys(data.rooms).find(
      id => data.rooms[id].ownerId === userId && data.rooms[id].guildId === guild.id && guild.channels.cache.has(id)
    );
    if (owned) await member.voice.setChannel(owned);
    else await createRoom(member, guild.channels.cache.get(lobbyId));
  } catch (err) {
    warn(`Could not make a VC in ${guild.name}`, err);
    await guild.channels.cache
      .get(lobbyId)
      ?.send(`<@${userId}> I couldn't make your VC. Staff: run \`/vc-setup\` to check my permissions, and check the category isn't full (50 channels max).`)
      .catch(() => {});
  } finally {
    creating.delete(key);
  }
}

export async function onVoiceState(before, after) {
  if (before.channelId === after.channelId) return;
  const guild = after.guild;
  // Close the old room first, so hopping from your own empty VC to the lobby makes a fresh one
  if (before.channelId) await closeIfEmpty(guild, before.channelId);
  if (after.channelId && after.channelId === data.guilds[guild.id]?.lobbyId) await onLobbyJoin(guild, after.id);
}

export function onChannelDelete(channel) {
  if (data.rooms[channel.id]) delete data.rooms[channel.id];
  else if (data.guilds[channel.guildId]?.lobbyId === channel.id) delete data.guilds[channel.guildId];
  else return;
  save();
}

// After a restart: tidy rooms that emptied while offline, and serve anyone waiting in the lobby
export async function catchUp(client) {
  for (const [id, room] of Object.entries(data.rooms)) {
    const guild = client.guilds.cache.get(room.guildId);
    if (!guild?.available) continue;
    if (guild.channels.cache.has(id)) await closeIfEmpty(guild, id);
    else {
      delete data.rooms[id];
      save();
    }
  }
  for (const [guildId, cfg] of Object.entries(data.guilds)) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild?.available) continue;
    for (const state of peopleIn(guild, cfg.lobbyId)) await onLobbyJoin(guild, state.id);
  }
}

// ---------- Slash commands ----------

async function onSetup(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = i.guild;
  const missing = guild.members.me.permissions.missing(REQUIRED);
  if (missing.length) {
    return i.editReply(`I'm missing these permissions: **${missing.join(', ')}**. Give them to my role, then run this again.`);
  }

  const old = data.guilds[guild.id];
  const category = i.options.getChannel('category');
  let lobby = i.options.getChannel('channel') || (!category && old && guild.channels.cache.get(old.lobbyId));
  if (lobby && data.rooms[lobby.id]) return i.editReply("That's someone's private VC. Pick a normal voice channel.");
  if (!lobby) {
    lobby = await guild.channels.create({
      name: '➕ Join to Create',
      type: ChannelType.GuildVoice,
      parent: category?.id,
      reason: `Set up by ${i.user.tag}`,
    });
  }
  data.guilds[guild.id] = {
    lobbyId: lobby.id,
    startLocked: i.options.getBoolean('start_locked') ?? old?.startLocked ?? false,
  };
  save();

  const lines = [
    `✅ Done! Anyone who joins <#${lobby.id}> gets their own VC.`,
    `New VCs start **${data.guilds[guild.id].startLocked ? 'locked' : 'open'}**.`,
  ];
  const blind = lobby.permissionsFor(guild.members.me).missing(REQUIRED);
  if (blind.length) lines.push(`⚠️ In that channel I'm missing: **${blind.join(', ')}**. Allow them there or it won't work.`);
  const denies = uncopyableDenies(guild, snapshot(lobby));
  if (denies.length) {
    lines.push(`⚠️ That channel blocks **${denies.join(', ')}** for some people. Give my role those permissions too, or the block won't carry over to new VCs.`);
  }
  if (old && old.lobbyId !== lobby.id && guild.channels.cache.has(old.lobbyId)) {
    lines.push(`The old one, <#${old.lobbyId}>, no longer does anything. You can delete it.`);
  }
  return i.editReply(lines.join('\n'));
}

async function onCommand(i) {
  const reply = content => i.reply({ content, flags: MessageFlags.Ephemeral });
  if (i.commandName === 'vc-setup') return onSetup(i);
  if (i.commandName === 'vc-disable') {
    const cfg = data.guilds[i.guildId];
    if (!cfg) return reply('It is already off.');
    delete data.guilds[i.guildId];
    save();
    return reply(`Turned off. You can delete <#${cfg.lobbyId}> if you don't need it.`);
  }
  if (i.commandName === 'vc-panel') {
    const id = Object.keys(data.rooms).find(r => data.rooms[r].ownerId === i.user.id && data.rooms[r].guildId === i.guildId);
    const channel = id && i.guild.channels.cache.get(id);
    if (!channel) return reply("You don't have a private VC open.");
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await postPanel(channel, data.rooms[id]);
    return i.editReply(`Posted in <#${id}>.`);
  }
}

// ---------- Panel dropdowns, menus and pop-ups ----------

const fail = msg => Object.assign(new Error(msg), { friendly: true });

// Applies a change on Discord first and only saves it if that worked
async function change(channel, edit) {
  const current = data.rooms[channel.id];
  if (!current) throw fail('This VC is already closed.');
  const next = structuredClone(current);
  edit(next);
  await channel.permissionOverwrites.set(buildOverwrites(channel.guild, next));
  data.rooms[channel.id] = next;
  save();
}

// Shows the latest settings and clears the dropdowns. usedId is the panel that was just used, if it's an older copy.
async function refreshPanel(channel, usedId) {
  const room = channel && data.rooms[channel.id];
  if (!room) return;
  const ids = new Set([room.panelId, usedId].filter(Boolean));
  await Promise.all([...ids].map(id => channel.messages.edit(id, panel(room, channel.userLimit)).catch(() => {})));
}

// People already inside keep access when the VC is locked or hidden
const keepCurrent = (channel, room) => {
  room.permitted = [...new Set([...room.permitted, ...peopleIn(channel.guild, channel.id).map(s => s.id)])];
};

// The VC owner can kick anyone, staff included. Bans skip staff so they can still get in to moderate.
async function checkTargets(i, room, ids, staffAllowed) {
  for (const id of ids) {
    if (id === i.user.id) throw fail("You can't do that to yourself.");
    if (id === room.ownerId) throw fail("You can't do that to the VC owner.");
    if (id === i.client.user.id) throw fail("You can't do that to me.");
    if (staffAllowed) continue;
    const member = await i.guild.members.fetch(id).catch(() => null);
    if (member && isStaff(member.permissions)) throw fail(`<@${id}> is server staff, so they can't be banned. You can kick them instead.`);
  }
}

// Only ever disconnects people who are in THIS room
async function removeFrom(channel, ids) {
  for (const id of ids) {
    const state = channel.guild.voiceStates.cache.get(id);
    if (state?.channelId === channel.id) await state.disconnect('Removed by the VC owner');
  }
}

const memberOptions = (i, skip) =>
  statesIn(i.guild, i.channelId)
    .filter(s => s.id !== i.client.user.id && !skip.includes(s.id))
    .map(s => ({ label: (s.member?.displayName || s.id).slice(0, 100), value: s.id }));

const open = {
  rename: (i, room, ch) => i.showModal(renameModal(ch.name)),
  limit: (i, room, ch) => i.showModal(limitModal(ch.userLimit)),
  invite: (i, room, ch, ask) => ask('Who can join, even when it is locked or hidden?', userPicker('invite-do', 'Pick people to invite')),
  ban: (i, room, ch, ask) => ask('Who should be banned from this VC?', userPicker('ban-do', 'Pick people to ban')),
  delete: (i, room, ch, ask) => ask('Delete this VC? Everyone in it gets disconnected.', confirmDelete()),
  kick: (i, room, ch, ask) => {
    const options = memberOptions(i, [room.ownerId, i.user.id]);
    if (!options.length) throw fail('There is nobody here to kick.');
    // Discord lists hold 25 at most, so a fuller VC gets the searchable member picker
    if (options.length > 25) return ask('Who should be kicked from this VC?', userPicker('kick-do', 'Pick people to kick'));
    return ask('Who should be kicked from this VC?', listPicker('kick-do', 'Pick people to kick', options, 5));
  },
  transfer: (i, room, ch, ask) => {
    const options = memberOptions(i, [room.ownerId]).filter(o => !i.guild.members.cache.get(o.value)?.user.bot);
    if (!options.length) throw fail('Nobody else is in the VC to give it to.');
    return ask('Who should own this VC?', listPicker('transfer-do', 'Pick the new owner', options.slice(0, 25)));
  },
  unban: async (i, room, ch, ask) => {
    if (!room.banned.length) throw fail('Nobody is banned from this VC.');
    const options = room.banned.slice(-25).map(id => {
      const user = i.client.users.cache.get(id);
      return { label: (user ? `${user.displayName} (@${user.username})` : id).slice(0, 100), value: id };
    });
    return ask('Who should be unbanned?', listPicker('unban-do', 'Pick people to unban', options, options.length));
  },
};

const act = {
  async lock(i, room, ch) {
    const locked = !room.locked;
    await change(ch, r => {
      r.locked = locked;
      if (locked) keepCurrent(ch, r);
    });
    return locked ? '🔒 Locked. Only people you invite can join now.' : '🔓 Unlocked. Anyone can join.';
  },
  async hide(i, room, ch) {
    const hidden = !room.hidden;
    await change(ch, r => {
      r.hidden = hidden;
      if (hidden) keepCurrent(ch, r);
    });
    return hidden ? '🙈 Hidden. Only people here, people you invite and staff can see it.' : '👁️ Everyone can see this VC again.';
  },
  async claim(i, room, ch) {
    const here = id => i.guild.voiceStates.cache.get(id)?.channelId === ch.id;
    if (room.ownerId === i.user.id) throw fail('You already own this VC.');
    if (!here(i.user.id)) throw fail('Join this VC first.');
    if (here(room.ownerId)) throw fail('The owner is still here.');
    await change(ch, r => {
      r.ownerId = i.user.id;
    });
    return '👑 This VC is yours now.';
  },
  async 'rename-do'(i, room, ch) {
    const name = i.fields.getTextInputValue('value').trim();
    if (!name) throw fail('The name can\'t be empty.');
    const recent = (renames.get(ch.id) || []).filter(t => Date.now() - t < RENAME_WINDOW);
    if (recent.length >= 2) {
      const mins = Math.ceil((recent[0] + RENAME_WINDOW - Date.now()) / 60_000);
      throw fail(`Discord only allows 2 renames every 10 minutes. Try again in ${mins} min.`);
    }
    await ch.setName(name);
    renames.set(ch.id, [...recent, Date.now()]);
    return '✏️ Renamed.';
  },
  async 'limit-do'(i, room, ch) {
    const text = i.fields.getTextInputValue('value').trim();
    if (!/^\d{1,2}$/.test(text)) throw fail('Type a number from 0 to 99. 0 means no limit.');
    await ch.setUserLimit(Number(text));
    return Number(text) ? `👥 Limit set to ${Number(text)}.` : '👥 Limit removed.';
  },
  async 'invite-do'(i, room, ch) {
    // Don't let an invite get around a server rule that keeps someone out of voice
    const lobby = i.guild.channels.cache.get(data.guilds[i.guildId]?.lobbyId);
    for (const id of i.values) {
      const member = await i.guild.members.fetch(id).catch(() => null);
      if (!member) throw fail(`<@${id}> isn't in this server.`);
      if (lobby && !lobby.permissionsFor(member).has([P.ViewChannel, P.Connect])) {
        throw fail(`<@${id}> isn't allowed to use private VCs in this server.`);
      }
    }
    await change(ch, r => {
      r.permitted = [...new Set([...r.permitted, ...i.values])];
      r.banned = r.banned.filter(id => !i.values.includes(id));
    });
    return `➕ ${mentions(i.values)} can now join <#${ch.id}>.`;
  },
  async 'transfer-do'(i, room, ch) {
    const [id] = i.values;
    if (i.guild.voiceStates.cache.get(id)?.channelId !== ch.id) throw fail('They left the VC.');
    await change(ch, r => {
      r.permitted = [...new Set([...r.permitted, r.ownerId])];
      r.ownerId = id;
    });
    return `🔁 <@${id}> owns this VC now.`;
  },
  async 'kick-do'(i, room, ch) {
    await checkTargets(i, room, i.values, true);
    const here = i.values.filter(id => i.guild.voiceStates.cache.get(id)?.channelId === ch.id);
    if (!here.length) throw fail('They are not in this VC.');
    // Drop any invite too, so a kicked person can't rejoin a locked VC
    if (i.values.some(id => room.permitted.includes(id))) {
      await change(ch, r => {
        r.permitted = r.permitted.filter(id => !i.values.includes(id));
      });
    }
    await removeFrom(ch, here);
    return `👢 Kicked ${mentions(here)}.`;
  },
  async 'ban-do'(i, room, ch) {
    await checkTargets(i, room, i.values);
    await change(ch, r => {
      r.banned = [...new Set([...r.banned, ...i.values])];
      r.permitted = r.permitted.filter(id => !i.values.includes(id));
    });
    await removeFrom(ch, i.values);
    return `🔨 Banned ${mentions(i.values)} from this VC.`;
  },
  async 'unban-do'(i, room, ch) {
    await change(ch, r => {
      r.banned = r.banned.filter(id => !i.values.includes(id));
    });
    return `🕊️ Unbanned ${mentions(i.values)}.`;
  },
};

async function onPanel(i) {
  const fromPanel = i.isStringSelectMenu() && i.customId.startsWith('sf:menu-');
  const action = fromPanel ? i.values[0] : i.customId.slice(3);
  // Follow-up menus and the delete confirmation live in a private reply, so update that instead of replying again
  const inReply = (i.isAnySelectMenu() && !fromPanel) || action === 'delete-yes';
  const ask = (content, components) =>
    i.reply({ content, components: [components], flags: MessageFlags.Ephemeral });
  const finish = content =>
    i.deferred || i.replied
      ? i.editReply({ content, components: [] })
      : i.reply({ content, flags: MessageFlags.Ephemeral });

  try {
    const ch = i.channel;
    const allowed = () => {
      const room = data.rooms[i.channelId];
      if (!room || !ch) throw fail('This VC is already closed.');
      if (action !== 'claim' && room.ownerId !== i.user.id && !isStaff(i.memberPermissions)) {
        throw fail('Only the VC owner can use this.');
      }
      return room;
    };

    if (open[action]) return await open[action](i, allowed(), ch, ask);

    if (inReply) await i.deferUpdate();
    else await i.deferReply({ flags: MessageFlags.Ephemeral });

    if (action === 'delete-yes') {
      allowed();
      await i.editReply({ content: 'Deleting…', components: [] });
      return await inOrder(ch.id, () => deleteRoom(i.guild, ch.id));
    }
    if (!act[action]) throw fail('That option is out of date. Use `/vc-panel` for a new panel.');
    // Ownership is checked again here, in case it changed while the menu was open
    const result = await inOrder(ch.id, () => act[action](i, allowed(), ch));
    await finish(result);
    if (!fromPanel) await refreshPanel(ch);
  } catch (err) {
    if (!err.friendly) warn(`Panel action "${action}" failed`, err);
    await finish(err.friendly ? err.message : 'Something went wrong. Ask staff to check my permissions.').catch(() => {});
  } finally {
    if (fromPanel) await refreshPanel(i.channel, i.message.id);
  }
}

export async function onInteraction(i) {
  if (!i.inCachedGuild()) return;
  if (i.isChatInputCommand()) return onCommand(i);
  if (i.customId?.startsWith('sf:')) return onPanel(i);
}
