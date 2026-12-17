// Soulforge Discord bot — runs inside the same program as the RUSHED bot, with its own login.
// Nothing here touches RUSHED's database, and a failure here never stops the RUSHED bot.
import { Client, GatewayIntentBits, MessageFlags } from 'discord.js';
import { catchUp, onChannelDelete, onInteraction, onVoiceState, voiceCommands } from './voice.js';

const RETRY_MS = 60_000;

export async function startSoulforge(token) {
  // No privileged intents needed
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    allowedMentions: { parse: [] },
  });

  const on = (event, fn) =>
    client.on(event, async (...args) => {
      try {
        await fn(...args);
      } catch (err) {
        console.error(`[Soulforge] ${event} failed:`, err.message);
      }
    });

  const register = guild =>
    guild.commands.set(voiceCommands).catch(err => console.error(`[Soulforge] Could not add commands to ${guild.name}:`, err.message));

  client.on('error', err => console.error('[Soulforge] Connection error:', err.message));
  on('clientReady', async () => {
    console.log(`[Soulforge] Logged in as ${client.user.tag} in ${client.guilds.cache.size} server(s)`);
    await Promise.all(client.guilds.cache.map(register));
    await catchUp(client);
  });
  on('guildCreate', register);
  on('voiceStateUpdate', onVoiceState);
  on('channelDelete', onChannelDelete);
  on('interactionCreate', async i => {
    try {
      await onInteraction(i);
    } catch (err) {
      console.error('[Soulforge] Command failed:', err.message);
      const content = 'Something went wrong. Check my permissions and try again.';
      if (i.deferred || i.replied) await i.editReply({ content }).catch(() => {});
      else if (i.isRepliable()) await i.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  });

  try {
    await client.login(token);
  } catch (err) {
    await client.destroy().catch(() => {});
    if (/invalid token/i.test(err.message)) {
      console.error('[Soulforge] Invalid token. Check GAME_BOT_TOKEN in your .env. The RUSHED bot is not affected.');
    } else {
      console.error(`[Soulforge] Login failed, trying again in 1 minute: ${err.message}`);
      setTimeout(() => startSoulforge(token), RETRY_MS);
    }
  }
  return client;
}
