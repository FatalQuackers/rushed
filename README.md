# RUSHED Discord Bot (Role Sync)

This branch (`bot`) contains the standalone Discord bot for the **RUSHED Scouting Dashboard** ([`main` branch](https://github.com/FatalQuackers/rushed/tree/main)).

Members who sign in with Discord on the dashboard (or link via `/link CODE`) automatically get the dashboard role matching their role in the RUSHED Discord server (`1573726328954294395`).

## Role mapping

Highest matching Discord role wins:

| Dashboard role | Access | Auto-matched role names (if Role ID left blank) |
|---|---|---|
| `Founder` | Full owner access | `Founder` |
| `Co-Founder` | Owner access | `Co-Founder`, `Co Founder` |
| `Management` | Staff (reviews games & trials) | `Management`, `Manager` |
| `Scout Lead` | Staff (reviews games & trials) | `Scout Lead`, `Lead Scout` |
| `Scout` | Full scouting & outreach | `Scout` |
| `Learning` | View-only + Courses & Trials | `Learning`, `Learner`, `Trainee`, `Trial` |

You can also paste exact Discord Role IDs inside **Dashboard → Settings → Discord Bot & Server Role Sync** without restarting the bot.

## Setup on Bot-Hosting.net (linked to this GitHub branch)

1. **Discord Developer Portal** ([discord.com/developers/applications](https://discord.com/developers/applications)):
   - Open your bot application → **Bot** → turn **ON** **Server Members Intent** and **Message Content Intent** (`Privileged Gateway Intents`). *(The bot still starts safely if Message Content Intent is off, but turning it on enables live ticket message mirroring into the Dashboard & full HTML transcripts.)*
   - Invite the bot to server `1573726328954294395` with scopes `bot` + `applications.commands`.
   - Under **OAuth2 → Redirects**, add:
     `https://ddaxsaaqljibhhatyhpz.supabase.co/auth/v1/callback`
2. **Supabase**:
   - Run [`supabase/setup.sql`](https://github.com/FatalQuackers/rushed/blob/main/supabase/setup.sql) from `main` in **SQL Editor → New query → Run**.
   - Open **Authentication → Providers → Discord**, toggle **Enabled**, and paste your Discord **Client ID** and **Client Secret**.
   - Open **Project Settings → API** and copy your **`service_role` / secret key** (keep it secret!).
3. **Bot-Hosting.net (Startup tab)**:
   - **Git Repo Address:** `https://github.com/FatalQuackers/rushed.git`
   - **Branch:** `bot`
   - **Auto Update:** `1` (enabled)
   - **Main File:** `index.js`
   - Create a `.env` file in the server's root folder (see [`.env.example`](.env.example)):
     ```env
     DISCORD_BOT_TOKEN=your_bot_token_here
     SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key_here
     ```
   - Click **Start**. The bot installs dependencies, connects to Supabase, registers all 11 slash commands, and shows **Bot online** in **Dashboard → Settings**.

## Commands

**Dashboard & Role Sync**
- `/link <code>` — Link your Discord account to your RUSHED dashboard profile
- `/sync` — Re-sync your Discord server role to the dashboard right now
- `/dashboard` — Check your dashboard role/status and get the link
- `/sync-all` — Sync every linked member in the server (Staff/Admin)

**Roblox Scouting**
- `/game <link or place ID>` — Full Roblox game info, Efficiency Factor, likes, update age & dashboard match check
- `/group <link or group ID>` — Roblox group details, owner, member count & public links
- `/groupgames <link or group ID>` — Public games owned by a Roblox group ranked by CCU & Efficiency
- `/socials <username, ID, profile or game link>` — Find public social links & owned groups on a Roblox profile
- `/track <link or place ID> [channel]` — Track a Roblox game for updates & major CCU swings
- `/tracked` — View all tracked games with live CCU & changes
- `/untrack <link, place ID, or name>` — Stop tracking a Roblox game

**Ultra-Advanced Ticket System (Discord + Live Dashboard Bridge)**
- `/ticket-panel [channel] [category] [support_role] [owner_role] [log_channel] [max_open]` — Configure & post the 5-department dropdown ticket panel
- `/ticket-convert [opener] [department]` — Convert an already-open ticket channel (e.g. Ticket Tool) into a live RUSHED Ticket in place
- `/ticket-claim` / `/ticket-transfer <staff>` — Claim, unclaim, or transfer a ticket
- `/ticket-priority <low|normal|high|urgent>` — Set live priority & channel emoji
- `/ticket-note <text>` — Save a private Staff-only internal note (invisible to user, saved in Staff HTML transcripts & Dashboard)
- `/ticket-snippet <add|remove|list>` — Manage custom Staff quick-reply macros
- `/ticket-add <user>` / `/ticket-remove <user>` / `/ticket-rename <name>` — Manage participants & channel name
- `/ticket-close [reason]` / `/ticket-transcript` — Lock ticket (with Reopen/Transcript/Delete controls) or export dark-mode HTML transcript
- `/ticket-blacklist <user> [reason]` — Toggle ticket blacklist
- `/ticket-stats` — Live SLA (avg first response & resolution time), 5-star CSAT rating & Staff Leaderboard
- **Website Dashboard Bridge (`Dashboard → Tickets & Forms`):** Staff+ can view open tickets & live messages, reply directly into Discord, add private internal Staff notes, claim, change priority, open private Staff Threads, escalate, promote to Scout, and close/reopen tickets from the web.

**Custom Forms & Staff Applications**
- `/form-panel [form] [channel]` — Post any custom form configured in **Dashboard → Tickets & Forms** (pre-loaded with `staff-app` for RUSHED Staff Applications)
- `/form-list` — List all custom forms configured on the Dashboard
- Staff can build/edit custom forms (up to 5 questions, target channel, review channel, ping role, auto-reward role on Accept) and accept/deny applications from either Discord or the Dashboard.

**Founder-Only Anonymous Bot Messenger (`Dashboard → Bot Messenger`)**
- Strictly visible & accessible **only to Founders** (enforced in both UI and PostgreSQL RLS).
- Send anonymous plain text or styled embed messages directly from the RUSHED bot to a specific user (DM), all Learners, all Scouts, all Staff, any Discord Role ID (DMs every member with that role), or any Discord Channel ID — with zero sender attribution.

**Multi-Server Welcome System (Works in ANY server you invite the bot to)**
- `/welcome-setup [channel] [title] [message] [footer] [color] [autorole]` — Configure classic Rushed Studio welcome embeds (with member avatar thumbnail + optional auto-role on join) per server
- `/welcome-test` — Post a live preview welcome card in the configured welcome channel
- `/welcome-disable` — Disable welcome cards for that server
- Slash commands auto-register in every server the bot joins (including your public community server!).

## Bot site control (`host.js`)

Set the host's **main file** to `host.js` instead of `index.js`. It runs the bot, restarts it after a crash, and takes Start, Stop, Restart and Update from **[the bot site](https://rushedstudio.xyz/bot/)** (Founders only). It needs the `bot_host` and `bot_commands` tables from `supabase/setup.sql`. Without them the bot still runs, only the buttons are off.

## One bot for both servers

Set `GAME_GUILD_ID` in `.env` to the game server's ID, invite the RUSHED bot there, and leave `GAME_BOT_TOKEN` blank. The RUSHED bot then runs the voice channel features below itself. Change its nickname and picture in that server to brand it as Soulforge.

## Soulforge bot (second bot, same program)

Set `GAME_BOT_TOKEN` in `.env` and the Soulforge bot starts alongside the RUSHED bot. It has its own login, commands and saved data (code in [`soulforge/`](soulforge/)) and never touches the RUSHED dashboard. It needs no privileged intents.

- `/vc-setup [category] [channel] [start_locked]` — Create the "join to create" voice channel (Manage Server only)
- `/vc-disable` — Turn it off
- `/vc-panel` — Post the control panel again in your private VC

Joining the lobby channel makes a private VC. Its chat gets a panel with two dropdowns: **VC Settings** (rename, limit, transfer, claim, delete) and **Permissions** (lock, hide, invite, kick, ban, unban). The VC deletes itself when everyone leaves.
