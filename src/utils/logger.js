/**
 * Kunlik fayl rotatsiyasi, xatolar fayli va saqlash muddati nazoratiga ega markaziy log tizimi.
 */
import fs from "node:fs";
import { readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { config } from "../config/env.js";

const LEVEL_PRIORITY = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

let currentLogDate = "";
let appStream = null;
let errorStream = null;

function getTashkentTimestampParts(date = new Date()) {
  const timeZone = config.cron.timezone || "Asia/Tashkent";
  const sv = date.toLocaleString("sv-SE", { timeZone });
  const [datePart, timePart] = sv.split(" ");
  const [year, month, day] = datePart.split("-");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return {
    isoDate: datePart,
    display: `${day}.${month}.${year} ${timePart}.${ms}`,
  };
}

function getLogDir() {
  return path.resolve(process.env.LOG_DIR || config.log.dir || "logs");
}

function sanitizeMeta(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      ...(value.code ? { code: value.code } : {}),
      ...(value.status ? { status: value.status } : {}),
      ...(value.response?.status ? { httpStatus: value.response.status } : {}),
      ...(value.response?.data ? { responseData: value.response.data } : {}),
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMeta(item, seen));
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (/token|password|secret/i.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    out[key] = sanitizeMeta(val, seen);
  }
  return out;
}

async function cleanupExpiredLogs(logDir, todayIsoDate) {
  const retentionDays = Math.max(1, Number(process.env.LOG_RETENTION_DAYS ?? config.log.retentionDays ?? 14));
  const cutoffMs = Date.parse(`${todayIsoDate}T00:00:00Z`) - retentionDays * 86400_000;

  try {
    const files = await readdir(logDir);
    for (const file of files) {
      const match = /^(?:app|error)-(\d{4}-\d{2}-\d{2})\.log$/.exec(file);
      if (!match) continue;
      const fileMs = Date.parse(`${match[1]}T00:00:00Z`);
      if (Number.isFinite(fileMs) && fileMs < cutoffMs) {
        await unlink(path.join(logDir, file)).catch(() => {});
      }
    }
  } catch {
    // Ignore cleanup errors when log directory is not readable yet
  }
}

function ensureStreams(isoDate) {
  const logDir = getLogDir();
  if (currentLogDate === isoDate && appStream && errorStream) {
    return;
  }

  if (appStream) {
    appStream.end();
    appStream = null;
  }
  if (errorStream) {
    errorStream.end();
    errorStream = null;
  }

  fs.mkdirSync(logDir, { recursive: true });
  appStream = fs.createWriteStream(path.join(logDir, `app-${isoDate}.log`), { flags: "a" });
  errorStream = fs.createWriteStream(path.join(logDir, `error-${isoDate}.log`), { flags: "a" });
  currentLogDate = isoDate;

  void cleanupExpiredLogs(logDir, isoDate);
}

function shouldLog(level) {
  const minLevel = (process.env.LOG_LEVEL || config.log.level || "info").toLowerCase();
  return (LEVEL_PRIORITY[level] ?? 20) >= (LEVEL_PRIORITY[minLevel] ?? 20);
}

function writeLog(level, category, message, meta) {
  if (!shouldLog(level)) return;

  const { isoDate, display } = getTashkentTimestampParts();
  ensureStreams(isoDate);

  const levelTag = level.toUpperCase();
  const cleanMeta = meta !== undefined ? sanitizeMeta(meta) : undefined;
  const metaSuffix =
    cleanMeta !== undefined && Object.keys(cleanMeta).length > 0
      ? ` ${JSON.stringify(cleanMeta)}`
      : "";

  const line = `[${display}] [${levelTag}] [${category}] ${message}${metaSuffix}`;

  appStream?.write(`${line}\n`);
  if (level === "warn" || level === "error") {
    errorStream?.write(`${line}\n`);
  }
}

export const logger = {
  debug(category, message, meta) {
    writeLog("debug", category, message, meta);
  },
  info(category, message, meta) {
    writeLog("info", category, message, meta);
  },
  warn(category, message, meta) {
    writeLog("warn", category, message, meta);
  },
  error(category, message, meta) {
    writeLog("error", category, message, meta);
  },
};

export async function closeLogger() {
  const streams = [appStream, errorStream].filter(Boolean);
  appStream = null;
  errorStream = null;
  currentLogDate = "";

  await Promise.all(
    streams.map(
      (stream) =>
        new Promise((resolve) => {
          stream.end(resolve);
        }),
    ),
  );
}
