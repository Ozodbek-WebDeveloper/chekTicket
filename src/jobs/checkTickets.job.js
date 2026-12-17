/**
 * Cron jadvali bo'yicha barcha faol (pauzada/blokda bo'lmagan) kuzatuvlarni cheklangan parallellikda tekshiradi hamda xabar yuboradi.
 */
import cron from "node-cron";
import { config } from "../config/env.js";
import { fetchRouteAvailability } from "../service/ticket.service.js";
import { isTelegramBlockedError, notifyWatchAvailableTrips } from "../service/telegram.service.js";
import { getBlockedChatIds, markUserBlocked } from "../service/user.service.js";
import { getAllWatches, markWatchesChecked, removeExpiredWatches } from "../service/watch.service.js";
import { runWithConcurrency } from "../utils/concurrency.js";
import { getTodayDateStr } from "../utils/date.js";
import { filterWatchItems } from "../utils/filters.js";
import { getWatchLabels } from "../utils/format.js";
import { logger } from "../utils/logger.js";

const lastNotifiedSeats = new Map();
const cronStats = {
  totalTicks: 0,
  totalNotifications: 0,
  lastTickAt: null,
  lastDurationMs: 0,
  lastNotificationsSent: 0,
  lastRouteErrors: 0,
};

export function getCronStats() {
  return { ...cronStats };
}

export function clearWatchNotificationState(watchId) {
  const prefix = `${watchId}|`;
  for (const key of lastNotifiedSeats.keys()) {
    if (key.startsWith(prefix)) {
      lastNotifiedSeats.delete(key);
    }
  }
}

function getWatchGroupKey(watch) {
  if (watch.transportType === "train") {
    return `train|${watch.fromCode}|${watch.toCode}|${watch.date}`;
  }
  return `bus|${watch.fromNameEn}|${watch.toNameEn}|${watch.date}`;
}

function pruneWatchState(activeWatchIds) {
  for (const key of lastNotifiedSeats.keys()) {
    const sepIdx = key.indexOf("|");
    const watchId = sepIdx === -1 ? key : key.slice(0, sepIdx);
    if (!activeWatchIds.has(watchId)) {
      lastNotifiedSeats.delete(key);
    }
  }
}

export async function runTicketCheck(api) {
  const tickStartedAt = Date.now();

  try {
    await removeExpiredWatches(getTodayDateStr(config.cron.timezone));

    const [watches, blockedChatIds] = await Promise.all([getAllWatches(), getBlockedChatIds()]);
    const activeWatches = watches.filter((w) => !w.paused && !blockedChatIds.has(w.chatId));
    pruneWatchState(new Set(activeWatches.map((w) => w.id)));

    if (activeWatches.length === 0) {
      cronStats.totalTicks += 1;
      cronStats.lastTickAt = new Date().toISOString();
      cronStats.lastDurationMs = Date.now() - tickStartedAt;
      cronStats.lastNotificationsSent = 0;
      cronStats.lastRouteErrors = 0;
      logger.info("CRON", "TICK_SKIPPED", {
        totalSaved: watches.length,
        blockedUsers: blockedChatIds.size,
        activeWatches: 0,
      });
      return;
    }

    const groups = new Map();
    for (const watch of activeWatches) {
      const key = getWatchGroupKey(watch);
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(watch);
    }

    const routeGroups = [...groups.values()];
    const concurrency = Math.max(
      1,
      Number(process.env.CRON_CONCURRENCY ?? config.cron.concurrency ?? 4),
    );

    logger.info("CRON", "TICK_START", {
      activeWatches: activeWatches.length,
      totalSaved: watches.length,
      uniqueRoutes: routeGroups.length,
      concurrency,
    });

    let totalNotifications = 0;
    let routeErrors = 0;
    const allCheckedUpdates = [];

    await runWithConcurrency(routeGroups, concurrency, async (groupWatches) => {
      const sample = groupWatches[0];
      const { fromLabel, toLabel } = getWatchLabels(sample);

      try {
        const { totalCount, rawAvailableItems } = await fetchRouteAvailability(sample);
        const checkedAt = new Date().toISOString();

        logger.info("CRON", "ROUTE_CHECKED", {
          type: sample.transportType,
          route: `${fromLabel} -> ${toLabel}`,
          date: sample.date,
          watchesInGroup: groupWatches.length,
          totalTrips: totalCount,
          rawAvailableTrips: rawAvailableItems.length,
        });

        for (const watch of groupWatches) {
          if (blockedChatIds.has(watch.chatId)) continue;

          const filteredItems = filterWatchItems(watch, rawAvailableItems);
          allCheckedUpdates.push({
            id: watch.id,
            lastCheckedAt: checkedAt,
            lastTotalCount: totalCount,
            lastAvailableCount: filteredItems.length,
          });

          const availableIds = new Set(filteredItems.map((item) => item.itemId));
          const prefix = `${watch.id}|`;
          for (const key of lastNotifiedSeats.keys()) {
            if (key.startsWith(prefix)) {
              const itemId = key.slice(prefix.length);
              if (!availableIds.has(itemId)) {
                lastNotifiedSeats.delete(key);
              }
            }
          }

          const itemsToNotify = filteredItems.filter(
            (item) => lastNotifiedSeats.get(`${watch.id}|${item.itemId}`) !== item.availableSeats,
          );

          if (itemsToNotify.length === 0) continue;

          try {
            await notifyWatchAvailableTrips(api, watch, itemsToNotify);
            for (const item of itemsToNotify) {
              lastNotifiedSeats.set(`${watch.id}|${item.itemId}`, item.availableSeats);
            }
            totalNotifications += 1;
            const totalFreeSeats = itemsToNotify.reduce((s, item) => s + Number(item.availableSeats ?? 0), 0);
            logger.info("CRON", "NOTIFY_SENT", {
              watchId: watch.id,
              chatId: watch.chatId,
              matchedTrips: itemsToNotify.length,
              totalFreeSeats,
            });
          } catch (notifyError) {
            if (isTelegramBlockedError(notifyError)) {
              blockedChatIds.add(watch.chatId);
              await markUserBlocked(watch.chatId);
              logger.warn("CRON", "USER_BLOCKED_SKIPPED", {
                watchId: watch.id,
                chatId: watch.chatId,
              });
              continue;
            }
            logger.error("CRON", "NOTIFY_ERROR", {
              watchId: watch.id,
              chatId: watch.chatId,
              error: notifyError,
            });
          }
        }
      } catch (routeError) {
        routeErrors += 1;
        logger.error("CRON", "ROUTE_ERROR", {
          type: sample.transportType,
          route: `${fromLabel} -> ${toLabel}`,
          date: sample.date,
          error: routeError,
        });
      }
    });

    await markWatchesChecked(allCheckedUpdates);

    const durationMs = Date.now() - tickStartedAt;
    cronStats.totalTicks += 1;
    cronStats.totalNotifications += totalNotifications;
    cronStats.lastTickAt = new Date().toISOString();
    cronStats.lastDurationMs = durationMs;
    cronStats.lastNotificationsSent = totalNotifications;
    cronStats.lastRouteErrors = routeErrors;

    logger.info("CRON", "TICK_END", {
      activeWatches: activeWatches.length,
      uniqueRoutes: routeGroups.length,
      notificationsSent: totalNotifications,
      routeErrors,
      durationMs,
    });
  } catch (error) {
    logger.error("CRON", "TICK_FATAL", {
      durationMs: Date.now() - tickStartedAt,
      error,
    });
  }
}

export function startCheckTicketsJob(api) {
  if (!cron.validate(config.cron.schedule)) {
    throw new Error(`Noto'g'ri CRON_SCHEDULE formati: "${config.cron.schedule}"`);
  }

  logger.info("CRON", "STARTED", {
    schedule: config.cron.schedule,
    concurrency: config.cron.concurrency,
    timezone: config.cron.timezone,
  });

  void runTicketCheck(api);

  return cron.schedule(config.cron.schedule, () => runTicketCheck(api), {
    timezone: config.cron.timezone,
    noOverlap: true,
  });
}
