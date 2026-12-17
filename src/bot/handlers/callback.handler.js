/**
 * Inline tugmalar (callback_query) bosilishini tegishli ekran va xizmatlarga yo'naltiradi.
 */
import { clearWatchNotificationState } from "../../jobs/checkTickets.job.js";
import {
  checkWatchAvailability,
  fetchRailwayStations,
  fetchStations,
} from "../../service/ticket.service.js";
import {
  buildAlertInlineKeyboard,
  formatWatchAvailableMessage,
} from "../../service/telegram.service.js";
import {
  getWatchById,
  markWatchChecked,
  removeWatch,
  toggleWatchPause,
  updateWatch,
} from "../../service/watch.service.js";
import { validateTravelDate } from "../../utils/date.js";
import { getWatchLabels } from "../../utils/format.js";
import { logger } from "../../utils/logger.js";
import { clearDraft, getDraft, resetDraft } from "../state/draftStore.js";
import {
  applyEditedWatchDate,
  ensureCanAddWatch,
  finalizeWatch,
  getMaxActiveDaysForDraft,
  showAdminStats,
  showDateStep,
  showEditWatchMenu,
  showFiltersStep,
  showLocationsStep,
  showMainMenu,
  showManualDatePrompt,
  showRailwayStationsStep,
  showStationsStep,
  showTransportPicker,
  showWatchesList,
} from "../ui/views.js";

async function handleCheckWatchCallback(ctx, watchId) {
  const watch = ctx.chatId ? await getWatchById(watchId, ctx.chatId) : null;
  if (!watch) {
    await ctx.answerCallbackQuery({ text: "Kuzatuv topilmadi" });
    await showWatchesList(ctx);
    return;
  }

  try {
    const { totalCount, availableItems } = await checkWatchAvailability(watch);
    await markWatchChecked(watch.id, totalCount, availableItems.length);
    const { fromLabel, toLabel } = getWatchLabels(watch);

    if (availableItems.length > 0) {
      const totalFree = availableItems.reduce((sum, item) => sum + Number(item.availableSeats ?? 0), 0);
      await ctx.answerCallbackQuery({
        text: `${availableItems.length} ta reysda jami ${totalFree} ta bo'sh joy bor!`,
      });
      await showWatchesList(ctx);
      await ctx.reply(formatWatchAvailableMessage(watch, availableItems), {
        parse_mode: "HTML",
        reply_markup: buildAlertInlineKeyboard(watch, true),
      });
      return;
    }

    const msg =
      totalCount > 0
        ? `${fromLabel} → ${toLabel} (${watch.date}): ${totalCount} ta reysda mos bo'sh o'rin yo'q.`
        : `${fromLabel} → ${toLabel} (${watch.date}): hozircha reyslar topilmadi.`;
    await ctx.answerCallbackQuery({ text: msg, show_alert: true });
    await showWatchesList(ctx);
  } catch (error) {
    logger.error("BOT_CALLBACK", "Qo'lda tekshirish xatosi", { watchId, chatId: ctx.chatId, error });
    await ctx.answerCallbackQuery({ text: "Tekshirishda xatolik yuz berdi", show_alert: true });
  }
}

async function handleStopWatchFromAlert(ctx, watchId) {
  const watch = ctx.chatId ? await getWatchById(watchId, ctx.chatId) : null;
  const removed = ctx.chatId ? await removeWatch(watchId, ctx.chatId) : false;
  await ctx.answerCallbackQuery({
    text: removed ? "✅ Kuzatuv to'xtatildi" : "Kuzatuv allaqachon o'chirilgan",
  });

  const msg = ctx.callbackQuery?.message;
  if (msg) {
    try {
      await ctx.api.editMessageReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: buildAlertInlineKeyboard(watch, false),
      });
    } catch {
      // Ignore if Telegram rejects markup edit (e.g., identical markup)
    }
  }
}

async function handleReverseWatchCallback(ctx, watchId) {
  if (!(await ensureCanAddWatch(ctx))) return;

  const watch = ctx.chatId ? await getWatchById(watchId, ctx.chatId) : null;
  if (!watch) {
    await showMainMenu(ctx);
    return;
  }

  if (watch.transportType === "train") {
    const items = await fetchRailwayStations();
    const fromStation = items.find((s) => s.code === watch.toCode);
    const toStation = items.find((s) => s.code === watch.fromCode);
    if (!fromStation || !toStation) {
      await showRailwayStationsStep(ctx, "from", 0);
      return;
    }
    resetDraft(ctx.chatId, {
      transportType: "train",
      fromStation,
      toStation,
      minSeats: watch.minSeats || 1,
      carType: watch.carType || "all",
    });
    await showDateStep(ctx);
    return;
  }

  const { stations } = await fetchStations();
  const fromStation = stations.from.find(
    (s) => s.name_en?.toLowerCase() === watch.toNameEn?.toLowerCase(),
  );
  const toStation = stations.to.find(
    (s) => s.name_en?.toLowerCase() === watch.fromNameEn?.toLowerCase(),
  );
  if (!fromStation || !toStation) {
    await showLocationsStep(ctx, "from");
    return;
  }
  resetDraft(ctx.chatId, {
    transportType: "bus",
    fromLocationId: fromStation.location_id,
    fromStation,
    toLocationId: toStation.location_id,
    toStation,
    minSeats: watch.minSeats || 1,
    carType: "all",
  });
  await showDateStep(ctx);
}

async function handleMenuCallback(ctx, data) {
  const chatId = ctx.chatId;
  if (data === "menu:home") {
    clearDraft(chatId);
    await showMainMenu(ctx);
  } else if (data === "menu:new") {
    clearDraft(chatId);
    await showTransportPicker(ctx);
  } else if (data === "menu:bus") {
    resetDraft(chatId, { transportType: "bus" });
    await showLocationsStep(ctx, "from");
  } else if (data === "menu:train") {
    resetDraft(chatId, { transportType: "train" });
    await showRailwayStationsStep(ctx, "from", 0);
  } else if (data === "menu:list") {
    await showWatchesList(ctx);
  } else if (data === "menu:stats") {
    await showAdminStats(ctx);
  }
}

async function handleRailwayCallback(ctx, data) {
  const chatId = ctx.chatId;

  if (data.startsWith("rfp:")) {
    await showRailwayStationsStep(ctx, "from", Number(data.slice(4)));
    return;
  }
  if (data.startsWith("rtp:")) {
    await showRailwayStationsStep(ctx, "to", Number(data.slice(4)));
    return;
  }

  const items = await fetchRailwayStations();
  if (data.startsWith("rf:")) {
    const station = items[Number(data.slice(3))];
    if (!station) {
      await showRailwayStationsStep(ctx, "from", 0);
      return;
    }
    const draft = getDraft(chatId);
    draft.transportType = "train";
    draft.fromStation = station;
    await showRailwayStationsStep(ctx, "to", 0);
    return;
  }

  const station = items[Number(data.slice(3))];
  const draft = getDraft(chatId);
  if (!station || !draft.fromStation) {
    await showRailwayStationsStep(ctx, "from", 0);
    return;
  }
  draft.transportType = "train";
  draft.toStation = station;
  await showDateStep(ctx);
}

async function handleBusCallback(ctx, data) {
  const chatId = ctx.chatId;

  if (data.startsWith("lf:")) {
    const locationId = Number(data.slice(3));
    const draft = getDraft(chatId);
    draft.transportType = "bus";
    draft.fromLocationId = locationId;
    await showStationsStep(ctx, "from", locationId, 0);
    return;
  }
  if (data.startsWith("sfp:")) {
    const [, locStr, pageStr] = data.split(":");
    await showStationsStep(ctx, "from", Number(locStr), Number(pageStr));
    return;
  }
  if (data.startsWith("lt:")) {
    const draft = getDraft(chatId);
    if (!draft.fromStation) {
      await showLocationsStep(ctx, "from");
      return;
    }
    const locationId = Number(data.slice(3));
    draft.toLocationId = locationId;
    await showStationsStep(ctx, "to", locationId, 0);
    return;
  }
  if (data.startsWith("stp:")) {
    const [, locStr, pageStr] = data.split(":");
    await showStationsStep(ctx, "to", Number(locStr), Number(pageStr));
    return;
  }

  const { stations } = await fetchStations();
  if (data.startsWith("sf:")) {
    const station = stations.from[Number(data.slice(3))];
    if (!station) {
      await showLocationsStep(ctx, "from");
      return;
    }
    const draft = getDraft(chatId);
    draft.transportType = "bus";
    draft.fromLocationId = station.location_id;
    draft.fromStation = station;
    await showLocationsStep(ctx, "to");
    return;
  }

  const station = stations.to[Number(data.slice(3))];
  const draft = getDraft(chatId);
  if (!station || !draft.fromStation) {
    await showLocationsStep(ctx, draft.fromStation ? "to" : "from");
    return;
  }
  draft.toLocationId = station.location_id;
  draft.toStation = station;
  await showDateStep(ctx);
}

async function handleFilterCallback(ctx, data) {
  const chatId = ctx.chatId;
  const draft = getDraft(chatId);
  if (!draft.fromStation || !draft.toStation || !draft.selectedDate) {
    await showMainMenu(ctx);
    return;
  }

  if (data === "flt:save") {
    await finalizeWatch(ctx, draft.selectedDate);
    return;
  }

  if (data.startsWith("flt:s:")) {
    draft.minSeats = Number(data.slice(6)) || 1;
    await showFiltersStep(ctx);
    return;
  }

  if (data.startsWith("flt:c:")) {
    draft.carType = data.slice(6) || "all";
    await showFiltersStep(ctx);
  }
}

async function handleEditCallback(ctx, data) {
  const chatId = ctx.chatId;

  if (data.startsWith("edtdt:")) {
    const watchId = data.slice(6);
    const watch = await getWatchById(watchId, chatId);
    if (!watch) {
      await showWatchesList(ctx);
      return;
    }
    resetDraft(chatId, {
      editingWatchId: watch.id,
      editingWatch: watch,
      transportType: watch.transportType,
    });
    await showDateStep(ctx);
    return;
  }

  if (data.startsWith("edts:") || data.startsWith("edtc:")) {
    const [, watchId, value] = data.split(":");
    const patch = data.startsWith("edts:")
      ? { minSeats: Number(value) || 1 }
      : { carType: value || "all" };
    const { watch, duplicate } = await updateWatch(watchId, chatId, patch);

    if (duplicate) {
      await showEditWatchMenu(
        ctx,
        watchId,
        "⚠️ <i>Bu sana va filtrlar bilan kuzatuv allaqachon mavjud.</i>",
      );
      return;
    }
    if (!watch) {
      await showWatchesList(ctx);
      return;
    }
    clearWatchNotificationState(watch.id);
    await showEditWatchMenu(ctx, watch.id, "✅ <i>Filtr yangilandi!</i>");
    return;
  }

  if (data.startsWith("edt:")) {
    await showEditWatchMenu(ctx, data.slice(4));
  }
}

export function registerCallbackHandler(bot) {
  bot.on("callback_query", async (ctx) => {
    const data = ctx.callbackQuery?.data || "";
    const chatId = ctx.chatId;

    if (data === "noop") {
      await ctx.answerCallbackQuery({ text: "Sahifa raqami" });
      return;
    }

    if (data.startsWith("chk:")) {
      await handleCheckWatchCallback(ctx, data.slice(4));
      return;
    }

    if (data.startsWith("stop:")) {
      await handleStopWatchFromAlert(ctx, data.slice(5));
      return;
    }

    if (data.startsWith("pau:")) {
      const updated = chatId ? await toggleWatchPause(data.slice(4), chatId) : null;
      await ctx.answerCallbackQuery({
        text: updated ? (updated.paused ? "⏸ Pauzaga qo'yildi" : "▶️ Qayta yoqildi") : "Topilmadi",
      });
      await showWatchesList(ctx);
      return;
    }

    await ctx.answerCallbackQuery();
    if (!chatId) return;

    if (data.startsWith("menu:")) {
      await handleMenuCallback(ctx, data);
      return;
    }

    if (data.startsWith("del:")) {
      await removeWatch(data.slice(4), chatId);
      await showWatchesList(ctx);
      return;
    }

    if (data.startsWith("rev:")) {
      await handleReverseWatchCallback(ctx, data.slice(4));
      return;
    }

    if (data.startsWith("edt:") || data.startsWith("edtdt:") || data.startsWith("edts:") || data.startsWith("edtc:")) {
      await handleEditCallback(ctx, data);
      return;
    }

    if (data.startsWith("flt:")) {
      await handleFilterCallback(ctx, data);
      return;
    }

    if (data.startsWith("rf") || data.startsWith("rt")) {
      await handleRailwayCallback(ctx, data);
      return;
    }

    if (
      data.startsWith("lf:") ||
      data.startsWith("sf") ||
      data.startsWith("lt:") ||
      data.startsWith("st")
    ) {
      await handleBusCallback(ctx, data);
      return;
    }

    if (data === "dt:manual") {
      await showManualDatePrompt(ctx);
      return;
    }

    if (data === "dt:back") {
      await showDateStep(ctx);
      return;
    }

    if (data.startsWith("dt:")) {
      const dateStr = data.slice(3);
      const draft = getDraft(chatId);
      const activeDays = await getMaxActiveDaysForDraft(draft);
      const check = validateTravelDate(dateStr, activeDays);
      if (!check.valid) {
        await ctx.reply(check.reason, { parse_mode: "HTML" });
        return;
      }
      if (draft.editingWatchId) {
        await applyEditedWatchDate(ctx, draft.editingWatchId, check.date);
        return;
      }
      await showFiltersStep(ctx, check.date);
    }
  });
}
