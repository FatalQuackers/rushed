// Soulforge bot — works out who can see and join a private VC
import { OverwriteType, PermissionFlagsBits as P, PermissionsBitField } from 'discord.js';

const ACCESS = P.ViewChannel | P.Connect;
const STAFF = [P.Administrator, P.ManageGuild, P.ManageChannels, P.MoveMembers, P.ModerateMembers];

// What the bot needs in the server for private VCs to work
export const REQUIRED = [
  P.ViewChannel,
  P.Connect,
  P.SendMessages,
  P.EmbedLinks,
  P.ReadMessageHistory,
  P.ManageChannels,
  P.ManageRoles,
  P.MoveMembers,
];
const BOT_ACCESS = REQUIRED.filter(p => p !== P.ManageRoles).reduce((a, b) => a | b, 0n);

export const isStaff = perms => !!perms && STAFF.some(p => perms.has(p));
export const permNames = bits => new PermissionsBitField(bits).toArray();

// Copy of a channel's permissions, saved so unlocking restores exactly what was there.
export function snapshot(channel) {
  return [...channel.permissionOverwrites.cache.values()].map(o => ({
    id: o.id,
    type: o.type,
    allow: o.allow.bitfield.toString(),
    deny: o.deny.bitfield.toString(),
  }));
}

// Discord refuses to let a bot set permissions it doesn't have itself. (Manage Roles is admin-only.)
const settable = guild => guild.members.me.permissions.bitfield & ~P.ManageRoles;

// "Deny" rules on the lobby the bot can't copy (e.g. a Muted role). Reported in /vc-setup.
export function uncopyableDenies(guild, base) {
  const missing = base.reduce((bits, o) => bits | BigInt(o.deny), 0n) & ~settable(guild) & ~P.ManageRoles;
  return permNames(missing);
}

// Builds the full permission list for a room from its saved state.
export function buildOverwrites(guild, room) {
  const map = new Map();
  const entry = (id, type) => {
    if (!map.has(id)) map.set(id, { id, type, allow: 0n, deny: 0n });
    return map.get(id);
  };
  const allow = (id, type, bits) => {
    const e = entry(id, type);
    e.allow |= bits;
    e.deny &= ~bits;
  };
  const deny = (id, type, bits) => {
    const e = entry(id, type);
    e.deny |= bits;
    e.allow &= ~bits;
  };

  for (const o of room.base) {
    // Skip roles that were deleted since the room was made
    if (o.type === OverwriteType.Role && !guild.roles.cache.has(o.id)) continue;
    map.set(o.id, { id: o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) });
  }

  const blocked = (room.locked ? P.Connect : 0n) | (room.hidden ? ACCESS : 0n);
  if (blocked) {
    // Any role or member with its own "allow" would otherwise walk straight through the lock
    for (const e of map.values()) if (e.allow & blocked) deny(e.id, e.type, blocked);
    deny(guild.id, OverwriteType.Role, blocked);
    // Server staff can always get in to moderate
    for (const role of guild.roles.cache.values()) {
      if (role.id !== guild.id && !role.managed && isStaff(role.permissions)) {
        allow(role.id, OverwriteType.Role, ACCESS);
      }
    }
  }

  // Only View + Connect are given out, so a server "Muted" role keeps working inside rooms
  for (const id of room.permitted) allow(id, OverwriteType.Member, ACCESS);
  for (const id of room.banned) deny(id, OverwriteType.Member, P.Connect);
  allow(room.ownerId, OverwriteType.Member, ACCESS);
  allow(guild.members.me.id, OverwriteType.Member, BOT_ACCESS);

  const mask = settable(guild);
  return [...map.values()].map(e => ({ ...e, allow: e.allow & mask, deny: e.deny & mask }));
}
