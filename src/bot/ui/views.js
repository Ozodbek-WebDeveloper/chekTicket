/**
 * Bot ekranlari (bosh menyu, kuzatuvlar ro'yxati, hudud/bekat/sana/filtr tanlash va yakunlash) ko'rinishlari.
 */
import { isAdminChat } from "../../config/env.js";
import { collectAdminStats, formatAdminStatsMessage } from "../../service/stats.service.js";
import {
  checkWatchAvailability,
  fetchRailwayStations,
  fetchStations,
} from "../../service/ticket.service.js";
import {
  buildAlertInlineKeyboard,
  formatWatchAvailableMessage,
} from "../../service/telegram.service.js";
import { clearWatchNotificationState } from "../../jobs/checkTickets.job.js";
import {
  addWatch,
  canUserAddWatch,
  getWatchById,
  getWatchesByChat,
  markWatchChecked,
  updateWatch,
} from "../../service/watch.service.js";
import {
  addDaysToDateStr,
  formatDateTimeUz,
  formatShortUzDate,
  getTodayDateStr,
} from "../../utils/date.js";
import {
  CAR_TYPE_OPTIONS,
  formatWatchFilterSummary,
  MIN_SEAT_OPTIONS,
} from "../../utils/filters.js";
import {
  escapeHtml,
  formatLocationLabel,
  formatRailwayStationLabel,
  getWatchLabels,
} from "../../utils/format.js";
import { clearDraft, getDraft } from "../state/draftStore.js";
import { logger } from "../../utils/logger.js";
import {
  appendPaginationRow,
  btn,
  buildAdaptiveRows,
  buildPersistentReplyKeyboard,
  STATIONS_PAGE_SIZE,
} from "./keyboard.js";

const DEFAULT_MAX_ACTIVE_DAYS = 183;

export async function getMaxActiveDaysForDraft(draft) {
  if (draft?.transportType === "train") {
    return DEFAULT_MAX_ACTIVE_DAYS;
  }
  try {
    const { activeDays } = await fetchStations();
    return activeDays;
  } catch {
    return DEFAULT_MAX_ACTIVE_DAYS;
  }
}

export async function renderText(ctx, text, inlineKeyboard) {
  const options = {
    parse_mode: "HTML",
    ...(inlineKeyboard ? { reply_markup: { inline_keyboard: inlineKeyboard } } : {}),
  };

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText({ text, ...options });
    } catch (error) {
      if (!String(error?.message).includes("message is not modified")) {
        throw error;
      }
    }
    return;
  }

  await ctx.reply(text, options);
}

export async function showMainMenu(ctx) {
  const watches = ctx.chatId ? await getWatchesByChat(ctx.chatId) : [];
  const listLabel =
    watches.length > 0 ? `📋 Mening kuzatuvlarim (${watches.length})` : "📋 Mening kuzatuvlarim";

  const keyboard = [
    [
      btn("🚌 Avtobus kuzatuvi", "menu:bus", "primary"),
      btn("🚆 Poyezd kuzatuvi", "menu:train", "primary"),
    ],
    [btn(listLabel, "menu:list")],
    ...(isAdminChat(ctx.chatId) ? [[btn("📊 Statistika", "menu:stats", "success")]] : []),
  ];

  const welcomeText = [
    "<b>🎫 Chipta Kuzatuv Botga xush kelibsiz!</b>",
    "",
    "Bu bot avtobus va poyezd reyslarida bo'sh o'rin chiqishini avtomatik kuzatib boradi.",
    "",
    "<b>Nimalar qila oladi:</b>",
    "• 🚌 <b>Avtobus va 🚆 Poyezd</b> reyslarini har 5 daqiqada avtomatik tekshiradi",
    "• ⚡ Bo'sh o'rin ochilishi bilan vaqt, narx va batafsil ma'lumot bilan xabar beradi",
    "• 🎛 <b>Filtrlar:</b> kerakli o'rin soni (<code>1+..4+</code>) va poyezd vagon turini (<code>Плацкарт</code>, <code>Купе</code>, <code>Люкс/СВ</code>, <code>O'tirish</code>) tanlash",
    "• 📋 <b>Boshqaruv:</b> kuzatuvni qo'lda tekshirish (🔄), tahrirlash (✏️), pauza qilish (⏸) va o'chirish (🗑)",
    "• 🔁 <b>Qaytish yo'nalishi:</b> bir tugma bilan teskari yo'nalishni ham kuzatuvga qo'shish",
    "",
    "<b>Buyruqlar:</b>",
    "/new — Yangi kuzatuv | /bus — Avtobus | /train — Poyezd | /list — Kuzatuvlarim",
    "",
    "<i>Boshlash uchun pastdagi tugmalardan birini tanlang:</i>",
  ].join("\n");

  if (!ctx.callbackQuery) {
    await ctx.reply(welcomeText, {
      parse_mode: "HTML",
      reply_markup: buildPersistentReplyKeyboard(isAdminChat(ctx.chatId)),
    });
    return;
  }

  await renderText(ctx, welcomeText, keyboard);
}

export async function showHelpMessage(ctx) {
  await ctx.reply(
    [
      "<b>ℹ️ Yordam va buyruqlar:</b>",
      "",
      "/start — Bosh menyu va bot imkoniyatlari",
      "/new — Yangi kuzatuv qo'shish",
      "/bus — Avtobus chiptasi kuzatuvi",
      "/train — Poyezd chiptasi kuzatuvi",
      "/list — Faol kuzatuvlar (tekshirish, tahrirlash, pauza, o'chirish)",
      "",
      "<i>Sanani tugma orqali tanlashingiz yoki <code>YYYY-MM-DD</code> / <code>DD.MM.YYYY</code> formatida yozib yuborishingiz mumkin.</i>",
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: buildPersistentReplyKeyboard(isAdminChat(ctx.chatId)),
    },
  );
}

export async function showAdminStats(ctx) {
  if (!isAdminChat(ctx.chatId)) {
    await ctx.reply("⛔ Bu bo'lim faqat admin uchun.");
    return;
  }

  const stats = await collectAdminStats();
  const keyboard = [
    [
      btn("🔄 Yangilash", "menu:stats", "primary"),
      btn("🏠 Bosh menyu", "menu:home"),
    ],
  ];

  await renderText(ctx, formatAdminStatsMessage(stats), keyboard);
}

export async function showLimitReached(ctx, currentCount, maxWatches) {
  clearDraft(ctx.chatId);
  const keyboard = [
    [
      btn("📋 Kuzatuvlarim", "menu:list", "primary"),
      btn("🏠 Bosh menyu", "menu:home"),
    ],
  ];

  await renderText(
    ctx,
    `⚠️ <b>Kuzatuvlar limiti to'ldi (${currentCount}/${maxWatches})</b>\n\nBitta foydalanuvchi ko'pi bilan <b>${maxWatches} ta</b> kuzatuv qo'sha oladi. Yangi yo'nalish qo'shish uchun avval eskilaridan birini o'chiring.`,
    keyboard,
  );
}

export async function ensureCanAddWatch(ctx) {
  if (!ctx.chatId) return true;
  const { allowed, currentCount, maxWatches } = await canUserAddWatch(ctx.chatId);
  if (!allowed) {
    await showLimitReached(ctx, currentCount, maxWatches);
    return false;
  }
  return true;
}

export async function showTransportPicker(ctx) {
  if (!(await ensureCanAddWatch(ctx))) return;

  const keyboard = [
    [
      btn("🚌 Avtobus", "menu:bus", "primary"),
      btn("🚆 Poyezd", "menu:train", "primary"),
    ],
    [btn("🏠 Bosh menyu", "menu:home")],
  ];

  await renderText(
    ctx,
    "<b>➕ Yangi kuzatuv</b>\n\nQaysi transport turini kuzatmoqchisiz?",
    keyboard,
  );
}

export async function showWatchesList(ctx) {
  const watches = await getWatchesByChat(ctx.chatId);

  if (watches.length === 0) {
    const keyboard = [
      [
        btn("🚌 Avtobus", "menu:bus", "primary"),
        btn("🚆 Poyezd", "menu:train", "primary"),
      ],
      [btn("🏠 Bosh menyu", "menu:home")],
    ];
    await renderText(
      ctx,
      "<b>📋 Mening kuzatuvlarim</b>\n\nHozircha faol kuzatuvlar yo'q. Yangi yo'nalish qo'shib boshlang.",
      keyboard,
    );
    return;
  }

  const lines = watches.map((w, i) => {
    const { icon, fromLabel, toLabel } = getWatchLabels(w);
    const statusBadge = w.paused ? "⏸ Pauzada" : "🟢 Faol";
    const checkedText = w.lastCheckedAt
      ? `<code>${escapeHtml(formatDateTimeUz(w.lastCheckedAt))}</code>`
      : "<i>hali tekshirilmagan</i>";
    const filterSummary = formatWatchFilterSummary(w);
    const filterLine = filterSummary ? `\n    🎛 Filtr: <i>${escapeHtml(filterSummary)}</i>` : "";

    return `${i + 1}. ${icon} <b>${escapeHtml(fromLabel)} → ${escapeHtml(toLabel)}</b> (${statusBadge})\n    📅 Sana: <code>${escapeHtml(w.date)}</code> (${escapeHtml(formatShortUzDate(w.date))})${filterLine}\n    ⏱ Oxirgi tekshiruv: ${checkedText}`;
  });

  const keyboard = [];
  watches.forEach((w, i) => {
    const { icon, fromLabel, toLabel } = getWatchLabels(w);
    keyboard.push([
      btn(
        `🔄 #${i + 1} ${icon} ${fromLabel} → ${toLabel} (${formatShortUzDate(w.date, false)})`,
        `chk:${w.id}`,
        "primary",
      ),
    ]);
    keyboard.push([
      btn("✏️ Tahrirlash", `edt:${w.id}`),
      btn(w.paused ? "▶️ Yoqish" : "⏸ Pauza", `pau:${w.id}`),
      btn("🗑 O'chir", `del:${w.id}`, "danger"),
    ]);
  });

  keyboard.push([
    btn("➕ Yangi kuzatuv", "menu:new", "success"),
    btn("🏠 Bosh menyu", "menu:home"),
  ]);

  await renderText(
    ctx,
    `<b>📋 Kuzatuvlar ro'yxati (${watches.length})</b>\n\n${lines.join("\n\n")}\n\n<i>Hozir tekshirish uchun yo'nalish tugmasini bosing.</i>`,
    keyboard,
  );
}

export async function showLocationsStep(ctx, direction) {
  if (direction === "from" && !(await ensureCanAddWatch(ctx))) return;
  getDraft(ctx.chatId).step = "idle";
  const { locations } = await fetchStations();
  const list = direction === "from" ? locations.from : locations.to;
  const prefix = direction === "from" ? "lf" : "lt";

  const keyboard = buildAdaptiveRows(
    list,
    (loc) => formatLocationLabel(loc),
    (loc) => `${prefix}:${loc.id}`,
  );

  if (direction === "from") {
    keyboard.push([btn("🏠 Bosh menyu", "menu:home")]);
    await renderText(
      ctx,
      "<b>🚌 1/5 • Jo'nash hududi</b>\n\nQaysi viloyat yoki shahardan yo'lga chiqasiz?",
      keyboard,
    );
    return;
  }

  const draft = getDraft(ctx.chatId);
  keyboard.push([
    btn("⬅️ Orqaga", `lf:${draft.fromLocationId}`),
    btn("✖️ Bekor qilish", "menu:home", "danger"),
  ]);
  await renderText(
    ctx,
    `📍 <b>Qayerdan:</b> ${escapeHtml(draft.fromStation?.name_uz)}\n\n<b>🚌 3/5 • Borish hududi</b>\nQaysi viloyat yoki shaharga borasiz?`,
    keyboard,
  );
}

export async function showStationsStep(ctx, direction, locationId, page = 0) {
  getDraft(ctx.chatId).step = "idle";
  const { locations, stations } = await fetchStations();
  const allStations = direction === "from" ? stations.from : stations.to;
  const locList = direction === "from" ? locations.from : locations.to;
  const location = locList.find((l) => l.id === locationId);
  const filtered = allStations.filter((s) => s.location_id === locationId);

  const totalPages = Math.max(1, Math.ceil(filtered.length / STATIONS_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = filtered.slice(safePage * STATIONS_PAGE_SIZE, (safePage + 1) * STATIONS_PAGE_SIZE);

  const stationPrefix = direction === "from" ? "sf" : "st";
  const pagePrefix = direction === "from" ? "sfp" : "stp";

  const keyboard = buildAdaptiveRows(
    slice,
    (st) => st.name_uz || st.name_en,
    (st) => `${stationPrefix}:${st._idx}`,
  );

  appendPaginationRow(keyboard, safePage, totalPages, (p) => `${pagePrefix}:${locationId}:${p}`);

  if (direction === "from") {
    keyboard.push([btn("⬅️ Hududlar", "menu:bus"), btn("🏠 Menyu", "menu:home")]);
    await renderText(
      ctx,
      `<b>🚌 2/5 • Jo'nash bekati</b>\nHudud: <b>${escapeHtml(location?.name_uz || "")}</b>`,
      keyboard,
    );
    return;
  }

  const draft = getDraft(ctx.chatId);
  keyboard.push([
    btn("⬅️ Hududlar", `sf:${draft.fromStation?._idx}`),
    btn("✖️ Bekor qilish", "menu:home", "danger"),
  ]);
  await renderText(
    ctx,
    `📍 <b>Qayerdan:</b> ${escapeHtml(draft.fromStation?.name_uz)}\n\n<b>🚌 4/5 • Borish bekati</b>\nHudud: <b>${escapeHtml(location?.name_uz || "")}</b>`,
    keyboard,
  );
}

export async function showRailwayStationsStep(ctx, direction, page = 0) {
  if (direction === "from" && !(await ensureCanAddWatch(ctx))) return;
  const items = await fetchRailwayStations();
  const draft = getDraft(ctx.chatId);
  draft.step = "idle";

  const list =
    direction === "to" && draft.fromStation
      ? items.filter((s) => s.code !== draft.fromStation.code)
      : items;

  const totalPages = Math.max(1, Math.ceil(list.length / STATIONS_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = list.slice(safePage * STATIONS_PAGE_SIZE, (safePage + 1) * STATIONS_PAGE_SIZE);

  const stationPrefix = direction === "from" ? "rf" : "rt";
  const pagePrefix = direction === "from" ? "rfp" : "rtp";

  const keyboard = buildAdaptiveRows(
    slice,
    (st) => formatRailwayStationLabel(st),
    (st) => `${stationPrefix}:${st._idx}`,
  );

  appendPaginationRow(keyboard, safePage, totalPages, (p) => `${pagePrefix}:${p}`);

  if (direction === "from") {
    keyboard.push([btn("🏠 Bosh menyu", "menu:home")]);
    await renderText(
      ctx,
      "<b>🚆 1/3 • Jo'nash vokzali</b>\n\nQaysi vokzaldan yo'lga chiqasiz?",
      keyboard,
    );
    return;
  }

  keyboard.push([
    btn("⬅️ Orqaga", "menu:train"),
    btn("✖️ Bekor qilish", "menu:home", "danger"),
  ]);
  await renderText(
    ctx,
    `📍 <b>Qayerdan:</b> ${escapeHtml(formatRailwayStationLabel(draft.fromStation))}\n\n<b>🚆 2/3 • Borish vokzali</b>\nQaysi vokzalga borasiz?`,
    keyboard,
  );
}

function getDraftRouteDisplay(draft) {
  if (draft.editingWatch) {
    const isTrain = draft.editingWatch.transportType === "train";
    const { icon, fromLabel, toLabel } = getWatchLabels(draft.editingWatch);
    return { isTrain, icon, fromDisplay: fromLabel, toDisplay: toLabel };
  }
  const isTrain = draft.transportType === "train";
  return {
    isTrain,
    icon: isTrain ? "🚆" : "🚌",
    fromDisplay: isTrain ? formatRailwayStationLabel(draft.fromStation) : draft.fromStation.name_uz,
    toDisplay: isTrain ? formatRailwayStationLabel(draft.toStation) : draft.toStation.name_uz,
  };
}

function buildFilterRows({ isTrain, minSeats, carType, makeSeatCb, makeCarCb }) {
  const seatRow = MIN_SEAT_OPTIONS.map((n) => {
    const active = minSeats === n;
    return btn(`${active ? "✅ " : ""}${n}+ o'rin`, makeSeatCb(n), active ? "primary" : undefined);
  });

  const rows = [seatRow];
  if (isTrain) {
    const carRows = buildAdaptiveRows(
      CAR_TYPE_OPTIONS,
      (opt) => `${carType === opt.key ? "✅ " : ""}${opt.label}`,
      (opt) => makeCarCb(opt.key),
    ).map((row) =>
      row.map((item) => {
        const key = item.callback_data.split(":").at(-1);
        return carType === key ? { ...item, style: "primary" } : item;
      }),
    );
    rows.push(...carRows);
  }
  return rows;
}

export async function showDateStep(ctx) {
  const draft = getDraft(ctx.chatId);
  draft.step = "waiting_date";

  const today = getTodayDateStr();
  const tomorrow = addDaysToDateStr(today, 1);
  const { isTrain, icon, fromDisplay, toDisplay } = getDraftRouteDisplay(draft);
  const backCallback = draft.editingWatchId
    ? `edt:${draft.editingWatchId}`
    : isTrain
      ? `rf:${draft.fromStation._idx}`
      : `lt:${draft.toLocationId}`;
  const stepLabel = draft.editingWatchId
    ? "📅 Yangi sanani tanlang"
    : isTrain
      ? "🚆 3/3 • Safar sanasi"
      : "🚌 5/5 • Safar sanasi";

  const keyboard = [
    [
      btn(`📅 Bugun • ${formatShortUzDate(today, false)}`, `dt:${today}`, "primary"),
      btn(`📅 Ertaga • ${formatShortUzDate(tomorrow, false)}`, `dt:${tomorrow}`, "primary"),
    ],
    [
      btn(formatShortUzDate(addDaysToDateStr(today, 2)), `dt:${addDaysToDateStr(today, 2)}`),
      btn(formatShortUzDate(addDaysToDateStr(today, 3)), `dt:${addDaysToDateStr(today, 3)}`),
    ],
    [
      btn(formatShortUzDate(addDaysToDateStr(today, 4)), `dt:${addDaysToDateStr(today, 4)}`),
      btn(formatShortUzDate(addDaysToDateStr(today, 5)), `dt:${addDaysToDateStr(today, 5)}`),
    ],
    [btn("✍️ Boshqa sana kiritish", "dt:manual", "success")],
    [
      btn("⬅️ Orqaga", backCallback),
      btn("✖️ Bekor qilish", "menu:home", "danger"),
    ],
  ];

  await renderText(
    ctx,
    `${icon} <b>Yo'nalish:</b> ${escapeHtml(fromDisplay)} → ${escapeHtml(toDisplay)}\n\n<b>${stepLabel}</b>\nQaysi kunga chipta kerak?`,
    keyboard,
  );
}

export async function showManualDatePrompt(ctx) {
  const draft = getDraft(ctx.chatId);
  if (!draft.editingWatchId && (!draft.fromStation || !draft.toStation)) {
    await showMainMenu(ctx);
    return;
  }

  draft.step = "waiting_date";
  const { isTrain, icon, fromDisplay, toDisplay } = getDraftRouteDisplay(draft);
  const backCb = draft.editingWatchId
    ? `edtdt:${draft.editingWatchId}`
    : isTrain
      ? `rt:${draft.toStation._idx}`
      : `st:${draft.toStation._idx}`;

  const keyboard = [
    [
      btn("⬅️ Orqaga", backCb),
      btn("✖️ Bekor qilish", "menu:home", "danger"),
    ],
  ];

  await renderText(
    ctx,
    `${icon} <b>Yo'nalish:</b> ${escapeHtml(fromDisplay)} → ${escapeHtml(toDisplay)}\n\n✍️ Sanani <code>YYYY-MM-DD</code> yoki <code>DD.MM.YYYY</code> formatida yozib yuboring.\nMasalan: <code>2026-12-25</code> yoki <code>25.12.2026</code>`,
    keyboard,
  );
}

export async function showFiltersStep(ctx, selectedDate) {
  const draft = getDraft(ctx.chatId);
  if (!draft.fromStation || !draft.toStation) {
    await showMainMenu(ctx);
    return;
  }

  draft.step = "idle";
  if (selectedDate) {
    draft.selectedDate = selectedDate;
  }
  draft.minSeats = draft.minSeats || 1;
  draft.carType = draft.carType || "all";

  const { isTrain, icon, fromDisplay, toDisplay } = getDraftRouteDisplay(draft);
  const keyboard = buildFilterRows({
    isTrain,
    minSeats: draft.minSeats,
    carType: draft.carType,
    makeSeatCb: (n) => `flt:s:${n}`,
    makeCarCb: (key) => `flt:c:${key}`,
  });

  keyboard.push([btn("✅ Kuzatuvni saqlash", "flt:save", "success")]);
  keyboard.push([
    btn("⬅️ Sana", "dt:back"),
    btn("✖️ Bekor qilish", "menu:home", "danger"),
  ]);

  const filterSummary = formatWatchFilterSummary({
    transportType: draft.transportType,
    minSeats: draft.minSeats,
    carType: draft.carType,
  });

  await renderText(
    ctx,
    `${icon} <b>Yo'nalish:</b> ${escapeHtml(fromDisplay)} → ${escapeHtml(toDisplay)}\n📅 <b>Sana:</b> <code>${escapeHtml(draft.selectedDate)}</code> (${escapeHtml(formatShortUzDate(draft.selectedDate))})\n\n<b>⚙️ Qo'shimcha filtrlar</b>\nHozirgi tanlov: <i>${escapeHtml(filterSummary || "1+ o'rin • Barchasi")}</i>`,
    keyboard,
  );
}

export async function showEditWatchMenu(ctx, watchId, noticeLine = "") {
  const watch = await getWatchById(watchId, ctx.chatId);
  if (!watch) {
    await showWatchesList(ctx);
    return;
  }

  clearDraft(ctx.chatId);
  const { icon, fromLabel, toLabel } = getWatchLabels(watch);
  const isTrain = watch.transportType === "train";
  const statusBadge = watch.paused ? "⏸ Pauzada" : "🟢 Faol";
  const filterSummary = formatWatchFilterSummary(watch);

  const keyboard = buildFilterRows({
    isTrain,
    minSeats: watch.minSeats || 1,
    carType: watch.carType || "all",
    makeSeatCb: (n) => `edts:${watch.id}:${n}`,
    makeCarCb: (key) => `edtc:${watch.id}:${key}`,
  });

  keyboard.push([btn("📅 Sanani o'zgartirish", `edtdt:${watch.id}`, "primary")]);
  keyboard.push([
    btn("⬅️ Kuzatuvlarim", "menu:list"),
    btn("🏠 Bosh menyu", "menu:home"),
  ]);

  const notice = noticeLine ? `\n\n${noticeLine}` : "";

  await renderText(
    ctx,
    `<b>✏️ Kuzatuvni tahrirlash</b>\n\n${icon} <b>Yo'nalish:</b> ${escapeHtml(fromLabel)} → ${escapeHtml(toLabel)} (${statusBadge})\n📅 <b>Sana:</b> <code>${escapeHtml(watch.date)}</code> (${escapeHtml(formatShortUzDate(watch.date))})\n🎛 <b>Filtr:</b> <i>${escapeHtml(filterSummary || "1+ o'rin • Barchasi")}</i>${notice}`,
    keyboard,
  );
}

export async function applyEditedWatchDate(ctx, watchId, newDate) {
  const chatId = ctx.chatId;
  const { watch, duplicate } = await updateWatch(watchId, chatId, { date: newDate });
  clearDraft(chatId);

  if (duplicate) {
    await showEditWatchMenu(ctx, watchId, "⚠️ <i>Bu sana va filtrlar bilan kuzatuv allaqachon mavjud.</i>");
    return;
  }

  if (!watch) {
    await showWatchesList(ctx);
    return;
  }

  clearWatchNotificationState(watch.id);

  try {
    const { totalCount, availableItems } = await checkWatchAvailability(watch);
    await markWatchChecked(watch.id, totalCount, availableItems.length);
  } catch (error) {
    logger.error("BOT_VIEW", "Tahrirlangan kuzatuvni tekshirishda xatolik", {
      watchId: watch.id,
      error,
    });
  }

  await showEditWatchMenu(ctx, watch.id, "✅ <i>Sana yangilandi!</i>");
}

async function canCreateReverseWatch(watch) {
  if (watch.transportType === "train") {
    return true;
  }
  try {
    const { stations } = await fetchStations();
    const revFrom = stations.from.some(
      (s) => s.name_en?.toLowerCase() === watch.toNameEn?.toLowerCase(),
    );
    const revTo = stations.to.some(
      (s) => s.name_en?.toLowerCase() === watch.fromNameEn?.toLowerCase(),
    );
    return revFrom && revTo;
  } catch {
    return false;
  }
}

export async function finalizeWatch(ctx, date) {
  const chatId = ctx.chatId;
  const draft = getDraft(chatId);

  if (!draft.fromStation || !draft.toStation) {
    await showMainMenu(ctx);
    return;
  }

  const isTrain = draft.transportType === "train";
  const minSeats = draft.minSeats || 1;
  const carType = isTrain ? draft.carType || "all" : "all";

  const payload = isTrain
    ? {
        chatId,
        transportType: "train",
        fromCode: draft.fromStation.code,
        fromName: draft.fromStation.name,
        fromNameUz: formatRailwayStationLabel(draft.fromStation),
        toCode: draft.toStation.code,
        toName: draft.toStation.name,
        toNameUz: formatRailwayStationLabel(draft.toStation),
        date,
        minSeats,
        carType,
      }
    : {
        chatId,
        transportType: "bus",
        fromNameEn: draft.fromStation.name_en,
        fromNameUz: draft.fromStation.name_uz || draft.fromStation.name_en,
        toNameEn: draft.toStation.name_en,
        toNameUz: draft.toStation.name_uz || draft.toStation.name_en,
        date,
        minSeats,
        carType: "all",
      };

  const { watch, created, limitReached, maxWatches } = await addWatch(payload);
  clearDraft(chatId);

  if (limitReached) {
    await showLimitReached(ctx, maxWatches, maxWatches);
    return;
  }

  const supportsReverse = await canCreateReverseWatch(watch);
  const keyboard = [
    ...(supportsReverse ? [[btn("🔁 Qaytishini ham qo'shish", `rev:${watch.id}`, "primary")]] : []),
    [
      btn("📋 Kuzatuvlarim", "menu:list"),
      btn("➕ Yana qo'shish", "menu:new", "success"),
    ],
    [btn("🏠 Bosh menyu", "menu:home")],
  ];

  const { icon, fromLabel, toLabel } = getWatchLabels(watch);
  const filterSummary = formatWatchFilterSummary(watch);
  const filterLine = filterSummary ? `\n🎛 <b>Filtr:</b> ${escapeHtml(filterSummary)}` : "";
  const baseInfo = `${created ? "✅ <b>Kuzatuv saqlandi!</b>" : "ℹ️ <b>Bu kuzatuv allaqachon faol.</b>"}\n\n${icon} <b>Yo'nalish:</b> ${escapeHtml(fromLabel)} → ${escapeHtml(toLabel)}\n📅 <b>Sana:</b> <code>${escapeHtml(watch.date)}</code> (${escapeHtml(formatShortUzDate(watch.date))})${filterLine}`;

  try {
    const { totalCount, availableItems } = await checkWatchAvailability(watch);
    await markWatchChecked(watch.id, totalCount, availableItems.length);

    if (availableItems.length > 0) {
      const totalFree = availableItems.reduce((sum, item) => sum + Number(item.availableSeats ?? 0), 0);
      await renderText(
        ctx,
        `${baseInfo}\n\n🎉 Hozirning o'zida <b>${availableItems.length} ta reysda jami ${totalFree} ta bo'sh joy</b> bor!`,
        keyboard,
      );
      await ctx.reply(formatWatchAvailableMessage(watch, availableItems), {
        parse_mode: "HTML",
        reply_markup: buildAlertInlineKeyboard(watch, true),
      });
      return;
    }

    const statusText =
      totalCount > 0
        ? `Hozircha ${totalCount} ta reysda mos bo'sh o'rin yo'q. O'rin chiqishi bilan xabar beraman.`
        : "Hozircha bu sana uchun reyslar chiqmagan. Reys yoki o'rin ochilishi bilan xabar beraman.";

    await renderText(ctx, `${baseInfo}\n\n⏳ ${statusText}`, keyboard);
  } catch (error) {
    logger.error("BOT_VIEW", "Dastlabki tekshiruv xatosi", { watchId: watch.id, error });
    await renderText(
      ctx,
      `${baseInfo}\n\n⏳ Dastlabki tekshiruvda xatolik bo'ldi, navbatdagi tekshiruvda qayta uriniladi.`,
      keyboard,
    );
  }
}
