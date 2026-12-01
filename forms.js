// RUSHED Custom Form Builder & Staff Applications Engine
// Configured live from Dashboard -> Tickets & Forms (Supabase `discord_forms` & `discord_form_submissions`).
// Supports /form-panel <id> [channel], /form-list, 1-click Dashboard posting,
// dynamic Discord Modals (up to 5 custom questions), and Accept/Deny from Discord OR Dashboard.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

export const formCommands = [
  new SlashCommandBuilder()
    .setName('form-panel')
    .setDescription('Post a custom application/form panel configured on the RUSHED Dashboard')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption(o =>
      o
        .setName('form')
        .setDescription('Form ID from Dashboard (default: staff-app)')
        .setRequired(false)
    )
    .addChannelOption(o =>
      o
        .setName('channel')
        .setDescription('Channel to post the form panel in (defaults to here)')
        .addChannelTypes(ChannelType.GuildText)
    ),
  new SlashCommandBuilder()
    .setName('form-list')
    .setDescription('List all custom forms configured on the RUSHED Dashboard')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
].map(c => c.toJSON());

export async function postFormPanelToChannel(channel, form) {
  const qs = Array.isArray(form.questions) ? form.questions.filter(q => q && q.label) : [];
  const emb = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`📋 ${form.title}`)
    .setDescription(
      (form.description || 'Click the button below to fill out this form.') +
        (qs.length ? `\n\n**Questions (${qs.length}):**\n` + qs.map((q, i) => `${i + 1}. ${q.label}`).join('\n') : '')
    )
    .setFooter({ text: `RUSHED Forms · ID: ${form.id}` })
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`form_open:${form.id}`)
      .setLabel((form.button_label || 'Apply Now').slice(0, 80))
      .setEmoji('📝')
      .setStyle(ButtonStyle.Primary)
  );
  return channel.send({ embeds: [emb], components: [row] });
}

export async function notifyFormDecision(client, supabase, sub, guildId) {
  const { data: form } = await supabase.from('discord_forms').select('*').eq('id', sub.form_id).maybeSingle();
  const title = form?.title || sub.form_id;

  // Assign auto-reward role on accept if configured
  let roleGranted = null;
  if (sub.status === 'accepted' && form?.reward_role_id && guildId) {
    try {
      const guild = client.guilds.cache.get(guildId) || (await client.guilds.fetch(guildId));
      const member = await guild.members.fetch({ user: sub.discord_id, force: true });
      const role = guild.roles.cache.get(form.reward_role_id) || (await guild.roles.fetch(form.reward_role_id));
      if (member && role) {
        await member.roles.add(role, `Accepted form: ${form.id}`);
        roleGranted = role.name;
      }
    } catch (err) {
      console.warn('[Forms] Could not grant reward role:', err.message);
    }
  }

  // DM applicant with decision
  try {
    const user = await client.users.fetch(sub.discord_id);
    const accepted = sub.status === 'accepted';
    const emb = new EmbedBuilder()
      .setColor(accepted ? 0x2fb46c : 0xf34b3f)
      .setTitle(accepted ? `🎉 Application Accepted — ${title}` : `Application Update — ${title}`)
      .setDescription(
        (accepted
          ? `Congratulations! Your **${title}** submission was **accepted** by the RUSHED team.`
          : `Thank you for applying to **${title}**. At this time your application was not accepted.`) +
          (roleGranted ? `\n\n• Assigned role: **@${roleGranted}**` : '') +
          (sub.reviewer_notes ? `\n\n**Staff Feedback:**\n${sub.reviewer_notes}` : '')
      )
      .setTimestamp();
    await user.send({ embeds: [emb] });
  } catch {}

  await supabase.from('discord_form_submissions').update({ notify_requested: false }).eq('id', sub.id);
}

export async function processPendingFormWork(client, supabase, defaultGuildId) {
  // 1. Dashboard 1-click "POST FORM TO DISCORD"
  const { data: forms } = await supabase
    .from('discord_forms')
    .select('*')
    .not('post_requested_at', 'is', null)
    .not('channel_id', 'is', null);
  for (const f of forms || []) {
    if (f.last_posted_at && new Date(f.last_posted_at) >= new Date(f.post_requested_at)) continue;
    try {
      const ch = await client.channels.fetch(f.channel_id);
      if (ch?.isTextBased()) {
        await postFormPanelToChannel(ch, f);
        await supabase.from('discord_forms').update({ last_posted_at: new Date().toISOString() }).eq('id', f.id);
        console.log(`[Forms] Posted form panel "${f.id}" to #${ch.name}`);
      }
    } catch (err) {
      console.warn(`[Forms] Failed posting form "${f.id}":`, err.message);
    }
  }

  // 2. Dashboard Accept/Deny notifications
  const { data: subs } = await supabase
    .from('discord_form_submissions')
    .select('*')
    .eq('notify_requested', true)
    .in('status', ['accepted', 'denied'])
    .limit(20);
  for (const s of subs || []) {
    await notifyFormDecision(client, supabase, s, defaultGuildId);
  }
}

export async function handleFormInteraction(interaction, { supabase, defaultGuildId }) {
  // 1. Slash commands
  if (interaction.isChatInputCommand()) {
    const { commandName } = interaction;
    if (commandName !== 'form-panel' && commandName !== 'form-list') return false;

    if (commandName === 'form-list') {
      await interaction.deferReply({ ephemeral: true });
      const { data: forms, error } = await supabase.from('discord_forms').select('id,title,enabled,questions').order('id');
      if (error || !forms?.length) {
        return interaction.editReply('No custom forms found yet. Create one in **Dashboard → Tickets & Forms** (and make sure `setup.sql` has been run).');
      }
      const lines = forms.map(
        f => `• **${f.title}** (\`${f.id}\`) — ${f.enabled ? '🟢 Open' : '🔴 Closed'} · ${(f.questions || []).length} questions`
      );
      return interaction.editReply(`**Configured RUSHED Forms:**\n${lines.join('\n')}\n\nUse \`/form-panel form:<id>\` to post any form in a channel.`);
    }

    if (commandName === 'form-panel') {
      await interaction.deferReply({ ephemeral: true });
      const formId = (interaction.options.getString('form') || 'staff-app').trim().toLowerCase();
      const targetCh = interaction.options.getChannel('channel') || interaction.channel;
      const { data: form, error } = await supabase.from('discord_forms').select('*').eq('id', formId).maybeSingle();
      if (error || !form) {
        return interaction.editReply(`No form found with ID \`${formId}\`. Run \`/form-list\` or configure it in **Dashboard → Tickets & Forms**.`);
      }
      await postFormPanelToChannel(targetCh, form);
      await supabase
        .from('discord_forms')
        .update({ channel_id: targetCh.id, last_posted_at: new Date().toISOString() })
        .eq('id', form.id);
      return interaction.editReply(`Posted **${form.title}** (\`${form.id}\`) in <#${targetCh.id}>!`);
    }
  }

  // 2. User clicked "Apply / Fill Out" button → show dynamic Modal from Dashboard config
  if (interaction.isButton() && interaction.customId.startsWith('form_open:')) {
    const formId = interaction.customId.split(':')[1];
    const { data: form } = await supabase.from('discord_forms').select('*').eq('id', formId).maybeSingle();
    if (!form) {
      await interaction.reply({ content: 'This form is no longer available.', ephemeral: true });
      return true;
    }
    if (!form.enabled) {
      await interaction.reply({ content: `**${form.title}** is currently closed to new submissions.`, ephemeral: true });
      return true;
    }
    const qs = (Array.isArray(form.questions) ? form.questions : []).filter(q => q && q.label).slice(0, 5);
    if (!qs.length) {
      await interaction.reply({ content: 'This form has no questions configured yet.', ephemeral: true });
      return true;
    }

    const modal = new ModalBuilder().setCustomId(`form_submit:${form.id}`).setTitle(form.title.slice(0, 45));
    qs.forEach((q, idx) => {
      const inp = new TextInputBuilder()
        .setCustomId(`q_${idx}`)
        .setLabel(q.label.slice(0, 45))
        .setStyle(q.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setRequired(q.required !== false)
        .setMaxLength(q.style === 'paragraph' ? 1000 : 200);
      if (q.placeholder) inp.setPlaceholder(q.placeholder.slice(0, 100));
      modal.addComponents(new ActionRowBuilder().addComponents(inp));
    });
    await interaction.showModal(modal);
    return true;
  }

  // 3. User submitted the form modal → save to Supabase + post Staff Review card
  if (interaction.isModalSubmit() && interaction.customId.startsWith('form_submit:')) {
    await interaction.deferReply({ ephemeral: true });
    const formId = interaction.customId.split(':')[1];
    const { data: form } = await supabase.from('discord_forms').select('*').eq('id', formId).maybeSingle();
    if (!form) return interaction.editReply('This form no longer exists.');

    const qs = (Array.isArray(form.questions) ? form.questions : []).filter(q => q && q.label).slice(0, 5);
    const answers = qs.map((q, idx) => ({
      q: q.label,
      a: (interaction.fields.getTextInputValue(`q_${idx}`) || '').trim(),
    }));

    const { data: saved, error } = await supabase
      .from('discord_form_submissions')
      .insert({
        form_id: form.id,
        discord_id: interaction.user.id,
        discord_tag: interaction.user.username,
        discord_avatar: interaction.user.displayAvatarURL({ size: 128 }),
        answers,
        status: 'pending',
      })
      .select('*')
      .single();

    if (error) {
      console.error('[Forms] Failed saving submission:', error.message);
      return interaction.editReply('Could not save your application right now. Please tell Staff.');
    }

    // Post review card to review channel if configured
    if (form.review_channel_id) {
      try {
        const revCh = await interaction.client.channels.fetch(form.review_channel_id);
        if (revCh?.isTextBased()) {
          const emb = new EmbedBuilder()
            .setColor(0xffdf61)
            .setTitle(`📥 New Submission · ${form.title}`)
            .setDescription(`Applicant: <@${interaction.user.id}> (**${interaction.user.tag}**)`)
            .setThumbnail(interaction.user.displayAvatarURL({ size: 128 }))
            .addFields(answers.map(a => ({ name: a.q.slice(0, 250), value: (a.a || '—').slice(0, 1000) })))
            .setFooter({ text: `Submission ID: ${saved.id} · Review here or on Dashboard → Tickets & Forms` })
            .setTimestamp();
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`form_decide:${saved.id}:accepted`).setLabel('Accept ✓').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`form_decide:${saved.id}:denied`).setLabel('Deny ✕').setStyle(ButtonStyle.Danger)
          );
          await revCh.send({
            content: form.ping_role_id ? `<@&${form.ping_role_id}>` : undefined,
            embeds: [emb],
            components: [row],
          });
        }
      } catch (err) {
        console.warn('[Forms] Could not post to review channel:', err.message);
      }
    }

    return interaction.editReply(
      `Thanks! Your **${form.title}** submission has been received and sent to RUSHED Staff for review. You'll receive a DM once a decision is made.`
    );
  }

  // 4. Staff clicked Accept / Deny in Discord review channel
  if (interaction.isButton() && interaction.customId.startsWith('form_decide:')) {
    if (
      !interaction.member?.permissions?.has(PermissionFlagsBits.ManageRoles) &&
      !interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)
    ) {
      await interaction.reply({ content: 'Only Staff with Manage Roles / Admin can accept or deny applications.', ephemeral: true });
      return true;
    }
    await interaction.deferReply({ ephemeral: true });
    const [, subId, status] = interaction.customId.split(':');
    const { data: sub, error } = await supabase
      .from('discord_form_submissions')
      .update({ status, reviewed_at: new Date().toISOString(), notify_requested: true })
      .eq('id', subId)
      .select('*')
      .maybeSingle();
    if (error || !sub) return interaction.editReply('Could not find that submission.');

    await notifyFormDecision(interaction.client, supabase, sub, interaction.guildId || defaultGuildId);
    try {
      const oldEmb = EmbedBuilder.from(interaction.message.embeds[0])
        .setColor(status === 'accepted' ? 0x2fb46c : 0xf34b3f)
        .setFooter({ text: `${status.toUpperCase()} by ${interaction.user.tag}` });
      await interaction.message.edit({ embeds: [oldEmb], components: [] });
    } catch {}
    return interaction.editReply(`Marked application as **${status.toUpperCase()}** and notified <@${sub.discord_id}>!`);
  }

  return false;
}
