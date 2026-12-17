/**
 * Admin uchun bot, foydalanuvchilar, kuzatuvlar, cron va bugungi so'rovlar statistikasini yig'uvchi xizmat.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config/env.js";
import { getCronStats } from "../jobs/checkTickets.job.js";
import { formatDateTimeUz, getTodayDateStr } from "../utils/date.js";
import { escapeHtml, getWatchLabels } from "../utils/format.js";
import { getAllUsers } from "./user.service.js";
import { getAllWatches } from "./watch.service.js";

function formatDurationHuman(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);

  const parts = [];
  if (days > 0) parts.push(`${days} kun`);
  if (hours > 0) parts.push(`${hours} soat`);
  parts.push(`${minutes} daqiqa`);
  return parts.join(" ");
}

async function readTodayLogCounts(todayStr) {
  const logDir = path.resolve(process.env.LOG_DIR || config.log.dir || "logs");
  const appLogPath = path.join(logDir, `app-${todayStr}.log`);
  const counts = { tgIn: 0, attoReq: 0, attoErr: 0, notifySent: 0 };

  try {
    const content = await readFile(appLogPath, "utf8");
    const lines = content.split("\n");
    for (const line of lines) {
      if (!line) continue;
      if (line.includes("[TG_IN]")) counts.tgIn += 1;
      else if (line.includes("[ATTO_HTTP_REQ]")) counts.attoReq += 1;
      else if (line.includes("[ATTO_HTTP_ERR]")) counts.attoErr += 1;
      else if (line.includes("[NOTIFY_SENT]")) counts.notifySent += 1;
    }
  } catch {
    // Log file may not exist yet before the first write of the day
  }

  return counts;
}

export async function collectAdminStats() {
  const todayStr = getTodayDateStr(config.cron.timezone);
  const [users, watches, todayLogs] = await Promise.all([
    getAllUsers(),
    getAllWatches(),
    readTodayLogCounts(todayStr),
  ]);

  const activeUsersToday = users.filter((u) => {
    if (!u.lastSeenAt) return false;
    return new Date(u.lastSeenAt).toLocaleDateString("sv-SE", { timeZone: config.cron.timezone }) === todayStr;
  }).length;

  const watchUserIds = new Set(watches.map((w) => w.chatId));
  const activeWatches = watches.filter((w) => !w.paused);
  const pausedWatches = watches.length - activeWatches.length;
  const busWatches = watches.filter((w) => w.transportType !== "train").length;
  const trainWatches = watches.filter((w) => w.transportType === "train").length;

  const routeCounts = new Map();
  const uniqueRouteKeys = new Set();

  for (const w of watches) {
    const { icon, fromLabel, toLabel } = getWatchLabels(w);
    const groupKey =
      w.transportType === "train"
        ? `train|${w.fromCode}|${w.toCode}|${w.date}`
        : `bus|${w.fromNameEn}|${w.toNameEn}|${w.date}`;
    uniqueRouteKeys.add(groupKey);

    const routeLabel = `${icon} ${fromLabel} → ${toLabel}`;
    routeCounts.set(routeLabel, (routeCounts.get(routeLabel) || 0) + 1);
  }

  const topRoutes = [...routeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([label, count]) => ({ label, count }));

  const blockedUsers = users.filter((u) => u.blocked).length;

  return {
    todayStr,
    users: {
      totalRecorded: users.length,
      activeToday: activeUsersToday,
      withWatches: watchUserIds.size,
      blocked: blockedUsers,
    },
    watches: {
      total: watches.length,
      active: activeWatches.length,
      paused: pausedWatches,
      bus: busWatches,
      train: trainWatches,
      uniqueRoutes: uniqueRouteKeys.size,
      topRoutes,
    },
    cron: getCronStats(),
    todayLogs,
    system: {
      uptime: formatDurationHuman(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    },
  };
}

export function formatAdminStatsMessage(stats) {
  const { users, watches, cron, todayLogs, system } = stats;
  const lastTickText = cron.lastTickAt
    ? `<code>${escapeHtml(formatDateTimeUz(cron.lastTickAt))}</code> (${cron.lastDurationMs} ms)`
    : "<i>hali ishlamagan</i>";

  const topRoutesBlock =
    watches.topRoutes.length > 0
      ? watches.topRoutes
          .map((r, idx) => `  ${idx + 1}. ${escapeHtml(r.label)} — <b>${r.count}</b> ta`)
          .join("\n")
      : "  <i>Yo'nalishlar yo'q</i>";

  return [
    `<b>📊 Admin Statistikasi</b> (<code>${escapeHtml(stats.todayStr)}</code>)`,
    "",
    "<b>👥 Foydalanuvchilar:</b>",
    `• Ro'yxatda: <b>${users.totalRecorded}</b> ta (bugun faol: <b>${users.activeToday}</b> | 🚫 bloklagan: <b>${users.blocked}</b>)`,
    `• Kuzatuvi borlar: <b>${users.withWatches}</b> ta`,
    "",
    "<b>📋 Kuzatuvlar:</b>",
    `• Jami: <b>${watches.total}</b> ta (🟢 ${watches.active} faol | ⏸ ${watches.paused} pauzada)`,
    `• Transport: 🚌 <b>${watches.bus}</b> avtobus | 🚆 <b>${watches.train}</b> poyezd`,
    `• Noyob yo'nalish+sana: <b>${watches.uniqueRoutes}</b> ta`,
    "",
    "<b>🔥 Top yo'nalishlar:</b>",
    topRoutesBlock,
    "",
    "<b>⚙️ Cron va Bugungi So'rovlar:</b>",
    `• Oxirgi tekshiruv: ${lastTickText}`,
    `• Oxirgi natija: <b>${cron.lastNotificationsSent}</b> xabar | <b>${cron.lastRouteErrors}</b> xato`,
    `• Session jami: <b>${cron.totalTicks}</b> sikl | <b>${cron.totalNotifications}</b> bildirishnoma`,
    `• Bugungi loglar: TG kiruvchi <b>${todayLogs.tgIn}</b> | API <b>${todayLogs.attoReq}</b> (xato: <b>${todayLogs.attoErr}</b>) | Xabar <b>${todayLogs.notifySent}</b>`,
    "",
    "<b>🖥 Tizim:</b>",
    `• Ishlash vaqti: <code>${escapeHtml(system.uptime)}</code> | RAM: <b>${system.memoryMb} MB</b>`,
  ].join("\n");
}
