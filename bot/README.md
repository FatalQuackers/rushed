# RUSHED Discord Bot (Role Sync)

Connects your Discord bot (hosted on **Bot-Hosting.net** or any Node.js host) to the **RUSHED Scouting Dashboard** so members who sign in with Discord automatically receive the dashboard role matching their role in the RUSHED Discord server (`1573726328954294395`).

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

## Setup on Bot-Hosting.net (linked to GitHub)

1. **Discord Developer Portal** ([discord.com/developers/applications](https://discord.com/developers/applications)):
   - Open your bot application → **Bot** → turn ON **Server Members Intent** (`Privileged Gateway Intents`).
   - Invite the bot to server `1573726328954294395` with scopes `bot` + `applications.commands`.
   - Under **OAuth2 → Redirects**, add your Supabase callback URL:
     `https://ddaxsaaqljibhhatyhpz.supabase.co/auth/v1/callback`
2. **Supabase**:
   - Run the updated [`supabase/setup.sql`](../supabase/setup.sql) in **SQL Editor → New query → Run**.
   - Open **Authentication → Providers → Discord**, toggle **Enabled**, and paste your Discord **Client ID** and **Client Secret**.
   - Optional (for 1-click linking on existing email accounts): open **Authentication → Settings** and enable **Manual Linking**. (Users can always link with `/link CODE` too.)
   - Open **Project Settings → API** and copy your **`service_role` / secret key** (keep it secret!).
3. **Bot-Hosting.net (Startup tab)**:
   - **Git Repo Address:** `https://github.com/FatalQuackers/rushed.git`
   - **Branch:** `main`
   - **Auto Update:** `1` (enabled)
   - **Main File:** `bot/index.js`
   - Add a `.env` file in the server's root folder (or in `bot/.env`) with:
     ```env
     DISCORD_BOT_TOKEN=your_bot_token_here
     SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key_here
     ```
   - Click **Start**. The bot installs dependencies from `package.json`, connects to Supabase, registers `/link`, `/sync`, `/dashboard`, and `/sync-all`, and shows **Bot online** inside **Dashboard → Settings**.
