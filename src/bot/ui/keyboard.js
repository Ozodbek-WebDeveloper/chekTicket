/**
 * Telegram inline va doimiy pastki (reply) tugmalarni rang, moslashuvchan grid va sahifalash bilan quruvchi UI komponent.
 */
import { ReplyKeyboardBuilder } from "node-telegram-bot-api";

export const STATIONS_PAGE_SIZE = 10;

export const MENU_BUTTONS = {
  BUS: "🚌 Avtobus",
  TRAIN: "🚆 Poyezd",
  LIST: "📋 Kuzatuvlarim",
  HELP: "❓ Yordam",
  STATS: "📊 Statistika",
};

export function buildPersistentReplyKeyboard(isAdmin = false) {
  const kb = new ReplyKeyboardBuilder()
    .text(MENU_BUTTONS.BUS)
    .text(MENU_BUTTONS.TRAIN)
    .row()
    .text(MENU_BUTTONS.LIST)
    .text(MENU_BUTTONS.HELP);

  if (isAdmin) {
    kb.row().text(MENU_BUTTONS.STATS);
  }

  return kb.build({
    resize_keyboard: true,
    is_persistent: true,
  });
}

export function btn(text, callbackData, style) {
  return {
    text,
    callback_data: callbackData,
    ...(style ? { style } : {}),
  };
}

export function buildAdaptiveRows(items, getLabel, getData, style) {
  const rows = [];
  let i = 0;

  while (i < items.length) {
    const current = items[i];
    const currentLabel = getLabel(current);
    const next = items[i + 1];

    if (next) {
      const nextLabel = getLabel(next);
      const fitsPair =
        currentLabel.length <= 15 &&
        nextLabel.length <= 15 &&
        currentLabel.length + nextLabel.length <= 26;

      if (fitsPair) {
        rows.push([
          btn(currentLabel, getData(current), style),
          btn(nextLabel, getData(next), style),
        ]);
        i += 2;
        continue;
      }
    }

    rows.push([btn(currentLabel, getData(current), style)]);
    i += 1;
  }

  return rows;
}

export function appendPaginationRow(keyboard, page, totalPages, makeCallbackData) {
  if (totalPages <= 1) return;
  const navRow = [];
  if (page > 0) {
    navRow.push(btn("◀️ Oldingi", makeCallbackData(page - 1)));
  }
  navRow.push(btn(`${page + 1} / ${totalPages}`, "noop"));
  if (page + 1 < totalPages) {
    navRow.push(btn("Keyingi ▶️", makeCallbackData(page + 1)));
  }
  keyboard.push(navRow);
}
