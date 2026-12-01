// RUSHED scouting dashboard — site settings.
// Fill in the two Supabase values (Supabase → Project Settings → API). Both are meant to be
// public: the database rules in supabase/setup.sql decide what each person can see and do.
window.RUSHED_DASH = {
  supabaseUrl: 'https://ddaxsaaqljibhhatyhpz.supabase.co',      // e.g. 'https://abcdefghijkl.supabase.co'
  supabaseAnonKey: 'sb_publishable_Dve2F1XY0U5lWRtLfVw6CQ_4Qi3jm9w',  // the "anon" / "publishable" key

  // Official RUSHED Discord server used for automatic role syncing.
  discordGuildId: '1573726328954294395',
  // Where new scouts open a ticket so an owner can verify them (fallback if not using Discord sync).
  accessTicketUrl: 'https://discord.com/channels/1573726328954294395/1573728940281827328',
  accessTicketName: '#🎫│d-access',
  // Link back to the main RUSHED website.
  mainSiteUrl: '../'
};
