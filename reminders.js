// Every 2 days, DM each Learning member who has not finished the Scout academy.
// Each reminder is logged in discord_bot_messages (shown in Dashboard -> Bot Messenger),
// and that log is what stops a restart from sending it again.
const LABEL = 'Academy reminder';
const EVERY_MS = 2 * 24 * 60 * 60_000;
const NEEDED = 3;
const URL = 'https://rushedstudio.xyz/dashboard/#training';

export function reminderText(name, quizDone, passed, waiting) {
  const steps = [];
  if (!quizDone) steps.push('Read "What to look for", then answer the 5 quick check questions.');
  if (passed + waiting < NEEDED) steps.push(`Send ${NEEDED - passed - waiting} more game(s) in "Find 3 games". Staff need to pass ${NEEDED}.`);
  if (!steps.length) return null; // nothing left for them to do
  return `Hi ${name}, your Scout academy isn't finished yet (${passed} of ${NEEDED} games passed).\n\n`
    + steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
    + `\n\nContinue here: ${URL}\nStuck? Ask staff in the Discord server.`;
}

const rows = async query => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
};

export async function sendAcademyReminders(client, supabase) {
  const learners = await rows(supabase.from('profiles').select('id, username, discord_id')
    .eq('role', 'learning').eq('status', 'approved').not('discord_id', 'is', null));
  if (!learners.length) return 0;
  const since = new Date(Date.now() - EVERY_MS).toISOString();
  let sent = 0;
  for (const m of learners) {
    const recent = await rows(supabase.from('discord_bot_messages').select('id')
      .eq('target_label', `${LABEL}: ${m.username}`.slice(0, 200)).gte('created_at', since).limit(1));
    if (recent.length) continue;
    const quiz = await rows(supabase.from('training_progress').select('completed')
      .eq('user_id', m.id).eq('module_id', 'drill-case-studies').eq('completed', true));
    const trials = await rows(supabase.from('trial_submissions').select('status').eq('user_id', m.id));
    const count = s => trials.filter(t => t.status === s).length;
    const text = reminderText(m.username, quiz.length > 0, count('passed'), count('pending'));
    if (!text) continue;
    // Log first: if the log can't be written, send nothing rather than repeat every hour.
    const log = await rows(supabase.from('discord_bot_messages').insert({
      target_type: 'user', target_value: m.discord_id, target_label: `${LABEL}: ${m.username}`.slice(0, 200),
      content: text, status: 'done', processed_at: new Date().toISOString(),
    }).select('id'));
    let update;
    try {
      const user = await client.users.fetch(m.discord_id);
      await user.send({ content: text, allowedMentions: { parse: [] } });
      sent++;
      update = { sent_count: 1 };
    } catch (err) {
      update = { status: 'error', failed_count: 1, result_note: `Could not DM: ${err.message}`.slice(0, 300) };
    }
    await supabase.from('discord_bot_messages').update(update).eq('id', log[0].id);
  }
  return sent;
}
