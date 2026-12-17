/**
 * Muhit o'zgaruvchilarini (.env) yuklaydi va ilova uchun markaziy konfiguratsiyani taqdim etadi.
 */
import "dotenv/config";

function parseAdminIds(raw) {
  return String(raw || "")
    .split(",")
    .map((id) => Number(id.trim()))
    .filter((id) => Number.isFinite(id) && id > 0);
}

function parsePositiveInt(raw, fallback) {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

function parseNonNegativeInt(raw, fallback) {
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : fallback;
}

export const config = {
  atto: {
    webUrl: process.env.ATTO_WEB_URL || "https://ticket.atto.uz/uz",
    tripsUrl: "https://tickets.atto.uz/v1.0/customer/avtoticket/trips/list",
    stationsUrl: "https://tickets.atto.uz/v1.0/customer/avtoticket/stations/list",
    railwaysStationsUrl: "https://tickets.atto.uz/v1.0/customer/eticket/railways/stations/list",
    railwaysSearchUrl: "https://tickets.atto.uz/v1.0/customer/eticket/railways/search/trains",
    timeoutMs: parsePositiveInt(process.env.ATTO_TIMEOUT_MS, 20000),
    maxRetries: parseNonNegativeInt(process.env.ATTO_MAX_RETRIES, 2),
    retryDelayMs: parsePositiveInt(process.env.ATTO_RETRY_DELAY_MS, 700),
    headers: {
      Api_version: process.env.API_VERSION || "1",
      Device_os: process.env.DEVICE_OS || "WINDOWS",
      language: process.env.API_LANGUAGE || "uz",
    },
  },
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN?.trim() || "",
    adminChatIds: parseAdminIds(process.env.ADMIN_CHAT_ID),
  },
  cron: {
    schedule: process.env.CRON_SCHEDULE || "*/5 * * * *",
    concurrency: parsePositiveInt(process.env.CRON_CONCURRENCY, 4),
    timezone: process.env.TIMEZONE || "Asia/Tashkent",
  },
  limits: {
    maxWatchesPerUser: parsePositiveInt(process.env.MAX_WATCHES_PER_USER, 5),
  },
  storage: {
    watchesPath: process.env.WATCHES_FILE || "data/watches.json",
    usersPath: process.env.USERS_FILE || "data/users.json",
  },
  log: {
    dir: process.env.LOG_DIR || "logs",
    retentionDays: parsePositiveInt(process.env.LOG_RETENTION_DAYS, 14),
    level: (process.env.LOG_LEVEL || "info").toLowerCase(),
  },
};

export function isAdminChat(chatId) {
  const num = Number(chatId);
  return Number.isFinite(num) && config.telegram.adminChatIds.includes(num);
}
