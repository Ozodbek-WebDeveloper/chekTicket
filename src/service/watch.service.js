/**
 * Foydalanuvchi kuzatuvlarini mahalliy JSON faylda saqlash, o'qish va yangilash (CRUD) xizmati.
 */
import { randomUUID } from "node:crypto";
import { config } from "../config/env.js";
import { createJsonStore } from "../utils/jsonStore.js";
import { logger } from "../utils/logger.js";

function normalizeWatch(w) {
  return {
    transportType: "bus",
    minSeats: 1,
    carType: "all",
    paused: false,
    ...w,
  };
}

const watchStore = createJsonStore(
  () => process.env.WATCHES_FILE || config.storage.watchesPath,
  normalizeWatch,
);

function isSameWatch(a, b) {
  if (
    a.chatId !== b.chatId ||
    a.transportType !== b.transportType ||
    a.date !== b.date ||
    Number(a.minSeats ?? 1) !== Number(b.minSeats ?? 1) ||
    (a.carType || "all") !== (b.carType || "all")
  ) {
    return false;
  }
  if (a.transportType === "train") {
    return a.fromCode === b.fromCode && a.toCode === b.toCode;
  }
  return a.fromNameEn === b.fromNameEn && a.toNameEn === b.toNameEn;
}

export async function getAllWatches() {
  return watchStore.readAll();
}

export async function getWatchesByChat(chatId) {
  const watches = await watchStore.readAll();
  return watches.filter((w) => w.chatId === chatId);
}

export async function getWatchById(watchId, chatId) {
  const watches = await watchStore.readAll();
  return watches.find((w) => w.id === watchId && w.chatId === chatId) || null;
}

export function getMaxWatchesPerUser() {
  const raw = Number(process.env.MAX_WATCHES_PER_USER ?? config.limits.maxWatchesPerUser ?? 5);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 5;
}

export async function canUserAddWatch(chatId) {
  const watches = await getWatchesByChat(chatId);
  const maxWatches = getMaxWatchesPerUser();
  return {
    allowed: watches.length < maxWatches,
    currentCount: watches.length,
    maxWatches,
  };
}

export async function addWatch(payload) {
  return watchStore.mutate(async (watches) => {
    const candidate = normalizeWatch(payload);
    const existing = watches.find((w) => isSameWatch(w, candidate));

    if (existing) {
      logger.info("WATCH", "ADD_DUPLICATE", {
        watchId: existing.id,
        chatId: existing.chatId,
        type: existing.transportType,
        date: existing.date,
      });
      return {
        nextItems: watches,
        result: { watch: existing, created: false, limitReached: false },
        changed: false,
      };
    }

    const maxWatches = getMaxWatchesPerUser();
    const userWatchCount = watches.filter((w) => w.chatId === candidate.chatId).length;
    if (userWatchCount >= maxWatches) {
      logger.warn("WATCH", "LIMIT_REACHED", {
        chatId: candidate.chatId,
        currentCount: userWatchCount,
        maxWatches,
      });
      return {
        nextItems: watches,
        result: { watch: null, created: false, limitReached: true, maxWatches },
        changed: false,
      };
    }

    const watch = {
      id: randomUUID().slice(0, 8),
      ...candidate,
      createdAt: new Date().toISOString(),
    };

    const nextItems = [...watches, watch];
    logger.info("WATCH", "CREATED", {
      watchId: watch.id,
      chatId: watch.chatId,
      type: watch.transportType,
      from: watch.fromNameUz || watch.fromName,
      to: watch.toNameUz || watch.toName,
      date: watch.date,
      minSeats: watch.minSeats,
      carType: watch.carType,
    });
    return { nextItems, result: { watch, created: true, limitReached: false }, changed: true };
  });
}

export async function updateWatch(watchId, chatId, patch) {
  return watchStore.mutate(async (watches) => {
    const index = watches.findIndex((w) => w.id === watchId && w.chatId === chatId);
    if (index === -1) {
      return { nextItems: watches, result: { watch: null, duplicate: false }, changed: false };
    }

    const candidate = normalizeWatch({ ...watches[index], ...patch });
    const hasDuplicate = watches.some((w, i) => i !== index && isSameWatch(w, candidate));
    if (hasDuplicate) {
      logger.warn("WATCH", "UPDATE_DUPLICATE", { watchId, chatId, patch });
      return { nextItems: watches, result: { watch: null, duplicate: true }, changed: false };
    }

    const nextItems = watches.slice();
    nextItems[index] = candidate;
    logger.info("WATCH", "UPDATED", { watchId, chatId, patch });
    return { nextItems, result: { watch: candidate, duplicate: false }, changed: true };
  });
}

export async function toggleWatchPause(watchId, chatId) {
  return watchStore.mutate(async (watches) => {
    let updatedWatch = null;
    const nextItems = watches.map((w) => {
      if (w.id === watchId && w.chatId === chatId) {
        updatedWatch = { ...w, paused: !w.paused };
        return updatedWatch;
      }
      return w;
    });

    if (!updatedWatch) {
      return { nextItems: watches, result: null, changed: false };
    }

    logger.info("WATCH", updatedWatch.paused ? "PAUSED" : "RESUMED", { watchId, chatId });
    return { nextItems, result: updatedWatch, changed: true };
  });
}

export async function removeWatch(watchId, chatId) {
  return watchStore.mutate(async (watches) => {
    const filtered = watches.filter((w) => !(w.id === watchId && w.chatId === chatId));
    if (filtered.length === watches.length) {
      return { nextItems: watches, result: false, changed: false };
    }
    logger.info("WATCH", "DELETED", { watchId, chatId });
    return { nextItems: filtered, result: true, changed: true };
  });
}

export async function removeExpiredWatches(todayStr) {
  return watchStore.mutate(async (watches) => {
    const active = watches.filter((w) => w.date >= todayStr);
    if (active.length === watches.length) {
      return { nextItems: watches, result: 0, changed: false };
    }
    const removed = watches.length - active.length;
    logger.info("WATCH", "EXPIRED_CLEANUP", { removed, todayStr });
    return { nextItems: active, result: removed, changed: true };
  });
}

export async function markWatchesChecked(updates) {
  if (!updates.length) return;
  const byId = new Map(updates.map((u) => [u.id, u]));

  return watchStore.mutate(async (watches) => {
    let changed = false;
    const nextItems = watches.map((watch) => {
      const info = byId.get(watch.id);
      if (!info) return watch;
      changed = true;
      return {
        ...watch,
        lastCheckedAt: info.lastCheckedAt,
        ...(info.lastTotalCount !== undefined ? { lastTotalCount: info.lastTotalCount } : {}),
        ...(info.lastAvailableCount !== undefined
          ? { lastAvailableCount: info.lastAvailableCount }
          : {}),
      };
    });

    return { nextItems, result: undefined, changed };
  });
}

export async function markWatchChecked(id, lastTotalCount, lastAvailableCount) {
  await markWatchesChecked([
    {
      id,
      lastCheckedAt: new Date().toISOString(),
      lastTotalCount,
      lastAvailableCount,
    },
  ]);
}
