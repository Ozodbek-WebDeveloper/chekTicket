/**
 * Botdan foydalangan Telegram foydalanuvchilarini saqlash, faollik statistikasini yuritish, bloklash holati va eski kuzatuvlardan tiklash xizmati.
 */
import { config } from "../config/env.js";
import { createJsonStore } from "../utils/jsonStore.js";
import { logger } from "../utils/logger.js";
import { getAllWatches } from "./watch.service.js";

const userStore = createJsonStore(
  () => process.env.USERS_FILE || config.storage.usersPath,
  (u) => ({
    interactions: 0,
    blocked: false,
    ...u,
  }),
);

export async function getAllUsers() {
  return userStore.readAll();
}

export async function getBlockedChatIds() {
  const users = await userStore.readAll();
  return new Set(users.filter((u) => u.blocked).map((u) => u.id));
}

export async function markUserBlocked(chatId) {
  if (!chatId) return;
  const nowIso = new Date().toISOString();

  await userStore.mutate(async (users) => {
    const idx = users.findIndex((u) => u.id === chatId);
    if (idx === -1) {
      const created = {
        id: chatId,
        username: null,
        firstName: "",
        lastName: "",
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        interactions: 0,
        blocked: true,
        blockedAt: nowIso,
      };
      logger.warn("USER", "BLOCKED", { chatId });
      return { nextItems: [...users, created], result: created, changed: true };
    }

    if (users[idx].blocked) {
      return { nextItems: users, result: users[idx], changed: false };
    }

    const nextItems = users.slice();
    nextItems[idx] = {
      ...nextItems[idx],
      blocked: true,
      blockedAt: nowIso,
    };
    logger.warn("USER", "BLOCKED", { chatId });
    return { nextItems, result: nextItems[idx], changed: true };
  });
}

export async function markUserUnblocked(chatId) {
  if (!chatId) return;

  await userStore.mutate(async (users) => {
    const idx = users.findIndex((u) => u.id === chatId);
    if (idx === -1 || !users[idx].blocked) {
      return { nextItems: users, result: null, changed: false };
    }

    const nextItems = users.slice();
    const updated = { ...nextItems[idx], blocked: false };
    delete updated.blockedAt;
    nextItems[idx] = updated;
    logger.info("USER", "UNBLOCKED", { chatId });
    return { nextItems, result: updated, changed: true };
  });
}

export async function recordUserActivity(from) {
  if (!from?.id || from.is_bot) return;

  const nowIso = new Date().toISOString();
  await userStore.mutate(async (users) => {
    const idx = users.findIndex((u) => u.id === from.id);
    if (idx === -1) {
      const created = {
        id: from.id,
        username: from.username || null,
        firstName: from.first_name || "",
        lastName: from.last_name || "",
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        interactions: 1,
        blocked: false,
      };
      return { nextItems: [...users, created], result: created, changed: true };
    }

    const current = users[idx];
    const nextUser = {
      ...current,
      username: from.username || current.username || null,
      firstName: from.first_name ?? current.firstName,
      lastName: from.last_name ?? current.lastName,
      lastSeenAt: nowIso,
      interactions: Number(current.interactions ?? 0) + 1,
    };

    const nextItems = users.slice();
    nextItems[idx] = nextUser;
    return { nextItems, result: nextUser, changed: true };
  });
}

async function fetchTelegramProfile(api, chatId) {
  if (!api) return null;
  try {
    const chat = await api.getChat({ chat_id: chatId });
    return {
      username: chat.username || null,
      firstName: chat.first_name || chat.title || "",
      lastName: chat.last_name || "",
    };
  } catch {
    return null;
  }
}

export async function syncUsersFromWatches(api = null) {
  const watches = await getAllWatches();
  if (watches.length === 0) {
    return { added: 0, enriched: 0 };
  }

  const activityByChat = new Map();
  for (const w of watches) {
    if (!w.chatId) continue;
    const ts = w.createdAt || new Date().toISOString();
    const prev = activityByChat.get(w.chatId);
    if (!prev) {
      activityByChat.set(w.chatId, { firstSeenAt: ts, lastSeenAt: ts });
    } else {
      if (ts < prev.firstSeenAt) prev.firstSeenAt = ts;
      if (ts > prev.lastSeenAt) prev.lastSeenAt = ts;
    }
  }

  const existingUsers = await userStore.readAll();
  const existingMap = new Map(existingUsers.map((u) => [u.id, u]));

  const profiles = new Map();
  for (const chatId of activityByChat.keys()) {
    const existing = existingMap.get(chatId);
    const needsProfile = !existing || (!existing.firstName && !existing.username);
    if (needsProfile && api) {
      const profile = await fetchTelegramProfile(api, chatId);
      if (profile) {
        profiles.set(chatId, profile);
      }
      await new Promise((r) => setTimeout(r, 35));
    }
  }

  const result = await userStore.mutate(async (users) => {
    const nextItems = users.slice();
    const indexById = new Map(nextItems.map((u, i) => [u.id, i]));
    let added = 0;
    let enriched = 0;

    for (const [chatId, activity] of activityByChat.entries()) {
      const profile = profiles.get(chatId);
      const idx = indexById.get(chatId);

      if (idx === undefined) {
        nextItems.push({
          id: chatId,
          username: profile?.username ?? null,
          firstName: profile?.firstName ?? "",
          lastName: profile?.lastName ?? "",
          firstSeenAt: activity.firstSeenAt,
          lastSeenAt: activity.lastSeenAt,
          interactions: 0,
          blocked: false,
        });
        indexById.set(chatId, nextItems.length - 1);
        added += 1;
        continue;
      }

      if (profile && !nextItems[idx].firstName && !nextItems[idx].username) {
        nextItems[idx] = {
          ...nextItems[idx],
          username: profile.username,
          firstName: profile.firstName,
          lastName: profile.lastName,
        };
        enriched += 1;
      }
    }

    return {
      nextItems,
      result: { added, enriched, total: nextItems.length },
      changed: added > 0 || enriched > 0,
    };
  });

  if (result.added > 0 || result.enriched > 0) {
    logger.info("USER", "SYNC_FROM_WATCHES", result);
  }
  return result;
}
