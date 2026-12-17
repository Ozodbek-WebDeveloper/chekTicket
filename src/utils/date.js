/**
 * Sana va vaqtni formatlash, hisoblash hamda safar sanasini validatsiya qilish yordamchilari.
 */
import { config } from "../config/env.js";

const UZ_MONTHS = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"];
const UZ_WEEKDAYS = ["Yak", "Dush", "Sesh", "Chor", "Pay", "Jum", "Shan"];
const DEFAULT_MAX_ACTIVE_DAYS = 183;

export function getTodayDateStr(timeZone = config.cron.timezone) {
  return new Date().toLocaleDateString("sv-SE", { timeZone });
}

export function addDaysToDateStr(dateStr, days) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function formatDateDdMmYyyy(isoDateStr) {
  const [year, month, day] = isoDateStr.split("-");
  return `${day}.${month}.${year}`;
}

export function formatDateTimeUz(isoStr, timeZone = config.cron.timezone) {
  if (!isoStr) return "";
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return "";
  const [datePart, timePart] = dt.toLocaleString("sv-SE", { timeZone }).split(" ");
  return `${formatDateDdMmYyyy(datePart)} ${timePart}`;
}

export function formatShortUzDate(dateStr, includeWeekday = true) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  const day = dt.getUTCDate();
  const month = UZ_MONTHS[dt.getUTCMonth()];
  if (!includeWeekday) {
    return `${day}-${month}`;
  }
  const weekday = UZ_WEEKDAYS[dt.getUTCDay()];
  return `${day}-${month} (${weekday})`;
}

function normalizeDateInput(raw) {
  const trimmed = String(raw ?? "").trim();

  const isoMatch = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  const dmyMatch = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  return null;
}

export function validateTravelDate(dateInput, activeDays = DEFAULT_MAX_ACTIVE_DAYS) {
  const normalized = normalizeDateInput(dateInput);
  if (!normalized) {
    return {
      valid: false,
      reason:
        "❌ Sana formati noto'g'ri.\n<code>YYYY-MM-DD</code> yoki <code>DD.MM.YYYY</code> ko'rinishida yuboring.\nMasalan: <code>2026-12-25</code> yoki <code>25.12.2026</code>",
    };
  }

  const parsed = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== normalized) {
    return {
      valid: false,
      reason:
        "❌ Bunday sana mavjud emas.\nQaytadan to'g'ri sana kiriting (masalan: <code>2026-12-25</code>).",
    };
  }

  const today = getTodayDateStr();
  const maxDate = addDaysToDateStr(today, activeDays);

  if (normalized < today) {
    return {
      valid: false,
      reason: `❌ O'tgan sanani tanlab bo'lmaydi (bugun: <code>${today}</code>).`,
    };
  }
  if (normalized > maxDate) {
    return {
      valid: false,
      reason: `❌ Eng uzoq sana: <code>${maxDate}</code> (${activeDays} kun ichida).`,
    };
  }

  return { valid: true, date: normalized };
}
