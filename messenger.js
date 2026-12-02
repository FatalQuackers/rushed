// RUSHED Founder-Only Anonymous Bot Messenger
// Processes `discord_bot_messages` queued from Dashboard -> Bot Messenger.
// NEVER mentions or leaks who sent the message — messages appear purely from the RUSHED bot.

import { EmbedBuilder } from 'discord.js';

function parseColor(raw) {
  const clean = String(raw || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) return parseInt(clean, 16);
  return 0x5865f2;
}

function buildPayload(job, userObj = null) {
  const text = String(job.content || '')
    .replace(/\{user\}/gi, userObj ? `<@${userObj.id}>` : '')
    .replace(/\{username\}/gi, userObj?.username || '')
    .slice(0, 2000);

  if (job.format === 'embed') {
    const emb = new EmbedBuilder().setColor(parseColor(job.embed_color)).setDescription(text);
    if (job.embed_title) emb.setTitle(String(job.embed_title).slice(0, 256));
    return { embeds: [emb] };
  }
  return { content: text };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function processBotMessages(client, supabase, { getSettings, findDiscordRoleForDashboard, fetchGuild }) {
  const { data: jobs, error } = await supabase
    .from('discord_bot_messages')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(10);

  if (error || !jobs?.length) return;

  for (const job of jobs) {
    // Atomic claim so overlapping polls/realtime events never double-send
    const { data: claimed } = await supabase
      .from('discord_bot_messages')
      .update({ status: 'sending' })
      .eq('id', job.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (!claimed) continue;

    let sent = 0;
    let failed = 0;
    let note = '';
    let finalStatus = 'done';

    try {
      if (job.target_type === 'channel') {
        const ch = await client.channels.fetch(job.target_value).catch(() => null);
        if (!ch || !ch.isTextBased()) {
          throw new Error(`Channel ${job.target_value} not found or bot lacks access.`);
        }
        await ch.send(buildPayload(job));
        sent = 1;
        note = `Posted anonymously in #${ch.name}.`;
      } else {
        // Resolve unique list of Discord user IDs to DM
        const recipientIds = new Set();

        if (job.target_type === 'user') {
          recipientIds.add(String(job.target_value).trim());
        } else if (job.target_type === 'role') {
          const group = String(job.target_value || '').trim();
          const roleList =
            group === 'learning'
              ? ['learning']
              : group === 'scout'
                ? ['scout']
                : group === 'staff'
                  ? ['scout_lead', 'management']
                  : ['learning', 'scout', 'scout_lead', 'management', 'co_founder', 'founder'];

          // 1. All linked approved dashboard profiles in this group
          const { data: profs } = await supabase
            .from('profiles')
            .select('discord_id,role')
            .eq('status', 'approved')
            .not('discord_id', 'is', null)
            .in('role', roleList);
          for (const p of profs || []) {
            if (p.discord_id) recipientIds.add(String(p.discord_id));
          }

          // 2. Also include server members who hold the matching Discord role (even if not linked yet!)
          try {
            const settings = await getSettings();
            const guild = await fetchGuild(settings.guildId);
            if (guild) {
              await guild.members.fetch().catch(() => {});
              for (const dashRole of roleList) {
                const dRole = findDiscordRoleForDashboard(guild, dashRole, settings.roleMap);
                if (!dRole) continue;
                for (const m of dRole.members.values()) {
                  if (!m.user?.bot) recipientIds.add(m.id);
                }
              }
            }
          } catch {}
        } else if (job.target_type === 'discord_role') {
          const rid = String(job.target_value).trim();
          let matchedGuild = null;
          let matchedRole = null;
          for (const g of client.guilds.cache.values()) {
            const r = g.roles.cache.get(rid) || (await g.roles.fetch(rid).catch(() => null));
            if (r) {
              matchedGuild = g;
              matchedRole = r;
              break;
            }
          }
          if (!matchedGuild || !matchedRole) {
            throw new Error(`Discord Role ID ${rid} not found in any server the bot is in.`);
          }
          await matchedGuild.members.fetch().catch(() => {});
          for (const m of matchedRole.members.values()) {
            if (!m.user?.bot) recipientIds.add(m.id);
          }
        }

        const targets = [...recipientIds];
        if (!targets.length) {
          throw new Error('No matching Discord members found for this target.');
        }

        for (let i = 0; i < targets.length; i++) {
          const uid = targets[i];
          try {
            const u = await client.users.fetch(uid);
            if (!u || u.bot) continue;
            await u.send(buildPayload(job, u));
            sent++;
          } catch {
            failed++;
          }
          if (i < targets.length - 1) await sleep(450);
        }

        if (sent === 0 && failed > 0) {
          finalStatus = 'error';
          note = `Could not DM any recipient (${failed} had DMs closed or blocked bot).`;
        } else {
          note = `Delivered anonymously to ${sent} member${sent === 1 ? '' : 's'}${failed ? ` · ${failed} had DMs closed` : ''}.`;
        }
      }
    } catch (err) {
      finalStatus = 'error';
      note = err.message || 'Failed sending message.';
    }

    await supabase
      .from('discord_bot_messages')
      .update({
        status: finalStatus,
        sent_count: sent,
        failed_count: failed,
        result_note: note,
        processed_at: new Date().toISOString(),
      })
      .eq('id', job.id);
  }
}
