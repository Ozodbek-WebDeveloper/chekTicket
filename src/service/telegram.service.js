/**
 * Bo'sh o'rinlar topilganda avtobus va poyezd xabarlarini HTML ko'rinishda formatlaydi va Telegramga yuboradi.
 */
import { config } from "../config/env.js";
import { formatShortUzDate } from "../utils/date.js";
import { escapeHtml, getWatchLabels } from "../utils/format.js";

function sumFreeSeats(items) {
  return items.reduce((sum, item) => sum + Number(item.availableSeats ?? 0), 0);
}

export function formatTripsMessage({ fromLabel, toLabel, date }, trips) {
  const totalFree = sumFreeSeats(trips);
  const header = [
    `🚌 <b>Bo'sh avtobus chiptasi topildi!</b>`,
    `Yo'nalish: <b>${escapeHtml(fromLabel)} → ${escapeHtml(toLabel)}</b>`,
    `Sana: <b>${escapeHtml(date)}</b> (${escapeHtml(formatShortUzDate(date))})`,
    `💺 Jami: <b>${trips.length} ta reysda ${totalFree} ta bo'sh joy</b>`,
  ].join("\n");

  const lines = trips.map((trip, index) => {
    const route = trip.route_name_uz || trip.route_name || "-";
    const price = Number(trip.price ?? 0).toLocaleString("uz-UZ");
    return [
      `\n${index + 1}. <b>${escapeHtml(route)}</b>`,
      `   🕒 Ketish: <code>${escapeHtml(trip.etd)}</code>`,
      `   💺 Bo'sh joy: <b>${trip.availableSeats} ta</b> (jami ${trip.seats_count} ta o'rindan)`,
      `   💵 Narx: <b>${escapeHtml(price)} so'm</b>`,
      `   🚌 Avtobus: ${escapeHtml(trip.bus_model_name)} (${escapeHtml(trip.bus_number)})`,
    ].join("\n");
  });

  return `${header}\n${lines.join("\n")}`;
}

export function formatTrainsMessage({ fromLabel, toLabel, date }, trains) {
  const totalFree = sumFreeSeats(trains);
  const header = [
    `🚆 <b>Bo'sh poyezd chiptasi topildi!</b>`,
    `Yo'nalish: <b>${escapeHtml(fromLabel)} → ${escapeHtml(toLabel)}</b>`,
    `Sana: <b>${escapeHtml(date)}</b> (${escapeHtml(formatShortUzDate(date))})`,
    `💺 Jami: <b>${trains.length} ta poyezdda ${totalFree} ta bo'sh joy</b>`,
  ].join("\n");

  const lines = trains.map((train, index) => {
    const carsLines = (train.availableCars ?? []).map((car) => {
      const price = Number(car.amount ?? 0).toLocaleString("uz-UZ");
      return `     • ${escapeHtml(car.typeShow || car.type)}: <b>${escapeHtml(car.freeSeats)} ta bo'sh joy</b> — <b>${escapeHtml(price)} so'm</b>`;
    });

    const depTime = train.departure?.localTime || "-";
    const depDate = train.departure?.localDate || "";
    const arrTime = train.arrival?.localTime || "-";
    const arrDate = train.arrival?.localDate || "";
    const brandLabel = train.brand ? ` (${escapeHtml(train.brand)})` : "";

    return [
      `\n${index + 1}. <b>${escapeHtml(train.number)}</b>${brandLabel}`,
      `   📍 ${escapeHtml(train.from)} → ${escapeHtml(train.to)}`,
      `   🕒 Ketish: <code>${escapeHtml(depTime)}</code> (${escapeHtml(depDate)}) → Kelish: <code>${escapeHtml(arrTime)}</code> (${escapeHtml(arrDate)})`,
      `   ⏱ Yo'lda: ${escapeHtml(train.timeInWay)} | 💺 Jami bo'sh joy: <b>${train.availableSeats} ta</b>`,
      ...carsLines,
    ].join("\n");
  });

  return `${header}\n${lines.join("\n")}`;
}

export function formatWatchAvailableMessage(watch, items) {
  const { fromLabel, toLabel } = getWatchLabels(watch);
  const labels = { fromLabel, toLabel, date: watch.date };

  return watch.transportType === "train"
    ? formatTrainsMessage(labels, items)
    : formatTripsMessage(labels, items);
}

export function buildWatchSearchUrl(watch) {
  const baseUrl = config.atto.webUrl.replace(/\/+$/, "");
  const dateMs = String(Date.parse(`${watch.date}T12:00:00+05:00`));
  const params = new URLSearchParams();

  if (watch.transportType === "train") {
    params.set("transportType", "train");
    params.set("stationFrom", String(watch.fromCode));
    params.set("stationTo", String(watch.toCode));
    params.set("fromName", watch.fromName || watch.fromNameUz);
    params.set("toName", watch.toName || watch.toNameUz);
    params.set("depDate", dateMs);
  } else {
    params.set("transportType", "bus");
    params.set("fromNameEn", watch.fromNameEn);
    params.set("toNameEn", watch.toNameEn);
    params.set("fromName", watch.fromNameUz || watch.fromNameEn);
    params.set("toName", watch.toNameUz || watch.toNameEn);
    params.set("date", dateMs);
  }

  return `${baseUrl}/search?${params.toString()}`;
}

export function buildAlertInlineKeyboard(watch, includeStop = true) {
  const url = watch ? buildWatchSearchUrl(watch) : config.atto.webUrl;
  const row = [{ text: "🌐 Saytda ochish", url }];
  if (includeStop && watch?.id) {
    row.push({
      text: "🔕 Kuzatuvni to'xtatish",
      callback_data: `stop:${watch.id}`,
      style: "danger",
    });
  }
  return { inline_keyboard: [row] };
}

export function isTelegramBlockedError(error) {
  const msg = String(error?.message || "").toLowerCase();
  return (
    msg.includes("bot was blocked by the user") ||
    msg.includes("user is deactivated") ||
    msg.includes("bot can't initiate conversation")
  );
}

export async function notifyWatchAvailableTrips(api, watch, items) {
  if (!items.length) return;

  await api.sendMessage({
    chat_id: watch.chatId,
    text: formatWatchAvailableMessage(watch, items),
    parse_mode: "HTML",
    reply_markup: buildAlertInlineKeyboard(watch, true),
  });
}
