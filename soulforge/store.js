// Soulforge bot — saved data (lobby channel per server + every open private VC)
// Kept separate from all RUSHED data. Survives restarts; ignored by git.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE =
  process.env.SOULFORGE_DATA_FILE ||
  join(dirname(fileURLToPath(import.meta.url)), 'soulforge-data.json');

function load() {
  try {
    if (existsSync(FILE)) {
      const parsed = JSON.parse(readFileSync(FILE, 'utf8'));
      return { guilds: parsed.guilds || {}, rooms: parsed.rooms || {} };
    }
  } catch (err) {
    console.warn('[Soulforge] Could not read saved data, starting fresh:', err.message);
  }
  return { guilds: {}, rooms: {} };
}

// guilds[guildId] = { lobbyId, startLocked }
// rooms[channelId] = { guildId, ownerId, base, locked, hidden, banned, permitted, settingsMsgId }
export const data = load();

export function save() {
  try {
    writeFileSync(`${FILE}.tmp`, JSON.stringify(data, null, 2));
    renameSync(`${FILE}.tmp`, FILE);
  } catch (err) {
    console.warn('[Soulforge] Could not save data:', err.message);
  }
}
