import { DISCORD_INVITE_URL } from "../discord.ts";

const INVITE_API = `https://discord.com/api/v10/invites/${DISCORD_INVITE_URL.split("/").pop()}?with_counts=true`;

/** About how many members of the Discord server are online, or null when Discord does not say. */
export const onlineCount = async (get: typeof fetch = fetch): Promise<number | null> => {
  try {
    const response = await get(INVITE_API);
    if (!response.ok) return null;
    const { approximate_presence_count: count } = await response.json();
    return typeof count === "number" ? count : null;
  } catch {
    return null;
  }
};
