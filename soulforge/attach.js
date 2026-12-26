// Runs Soulforge's voice channel features on a bot that's already logged in (one-bot mode).
import { MessageFlags } from 'discord.js';
import { catchUp, onChannelDelete, onInteraction, onVoiceState, voiceCommands } from './voice.js';

export const soulforgeCommands = voiceCommands;
const NAMES = new Set(voiceCommands.map(c => c.name));

export async function safeInteraction(i) {
  try {
    await onInteraction(i);
  } catch (err) {
    console.error('[Soulforge] Command failed:', err.message);
    const content = 'Something went wrong. Check my permissions and try again.';
    if (i.deferred || i.replied) await i.editReply({ content }).catch(() => {});
    else if (i.isRepliable()) await i.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
  }
}

// Returns a function that handles an interaction and says whether it was one of Soulforge's
export function attachSoulforge(client, guildId) {
  const on = (event, fn) =>
    client.on(event, async (...args) => {
      try {
        await fn(...args);
      } catch (err) {
        console.error(`[Soulforge] ${event} failed:`, err.message);
      }
    });
  on('clientReady', async () => {
    if (!client.guilds.cache.has(guildId)) console.warn(`[Soulforge] The RUSHED bot isn't in the game server (${guildId}) yet. Invite it there.`);
    await catchUp(client);
  });
  on('voiceStateUpdate', (before, after) => after.guild.id === guildId && onVoiceState(before, after));
  on('channelDelete', channel => channel.guildId === guildId && onChannelDelete(channel));

  return async i => {
    if (i.guildId !== guildId) return false;
    const ours = i.isChatInputCommand() ? NAMES.has(i.commandName) : i.customId?.startsWith('sf:');
    if (!ours) return false;
    await safeInteraction(i);
    return true;
  };
}
