/**
 * Pastki doimiy menyu tugmalari va qo'lda kiritilgan sana matnini qayta ishlaydi.
 */
import { validateTravelDate } from "../../utils/date.js";
import { logger } from "../../utils/logger.js";
import { clearDraft, findDraft, resetDraft } from "../state/draftStore.js";
import { btn, MENU_BUTTONS } from "../ui/keyboard.js";
import {
  applyEditedWatchDate,
  getMaxActiveDaysForDraft,
  showAdminStats,
  showFiltersStep,
  showHelpMessage,
  showLocationsStep,
  showRailwayStationsStep,
  showWatchesList,
} from "../ui/views.js";

const MENU_ACTIONS = {
  [MENU_BUTTONS.BUS]: async (ctx) => {
    resetDraft(ctx.chatId, { transportType: "bus" });
    await showLocationsStep(ctx, "from");
  },
  [MENU_BUTTONS.TRAIN]: async (ctx) => {
    resetDraft(ctx.chatId, { transportType: "train" });
    await showRailwayStationsStep(ctx, "from", 0);
  },
  [MENU_BUTTONS.LIST]: async (ctx) => {
    clearDraft(ctx.chatId);
    await showWatchesList(ctx);
  },
  [MENU_BUTTONS.HELP]: async (ctx) => {
    await showHelpMessage(ctx);
  },
  [MENU_BUTTONS.STATS]: async (ctx) => {
    await showAdminStats(ctx);
  },
};

export function registerMessageHandler(bot) {
  bot.on("message", async (ctx) => {
    const text = ctx.message?.text?.trim();
    const chatId = ctx.chatId;
    if (!text || !chatId || text.startsWith("/")) return;

    const menuAction = MENU_ACTIONS[text];
    if (menuAction) {
      await menuAction(ctx);
      return;
    }

    const draft = findDraft(chatId);

    if (!draft || draft.step !== "waiting_date") {
      await ctx.reply(
        "Iltimos, pastdagi menyu tugmalaridan foydalaning yoki /start bosing.",
        {
          reply_markup: {
            inline_keyboard: [[btn("🏠 Bosh menyu", "menu:home", "primary")]],
          },
        },
      );
      return;
    }

    try {
      const activeDays = await getMaxActiveDaysForDraft(draft);
      const check = validateTravelDate(text, activeDays);

      if (!check.valid) {
        const backCb = draft.editingWatchId
          ? `edt:${draft.editingWatchId}`
          : draft.transportType === "train"
            ? `rf:${draft.fromStation?._idx ?? 0}`
            : `lt:${draft.toLocationId ?? 0}`;

        await ctx.reply(check.reason, {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [
                btn("⬅️ Orqaga", backCb),
                btn("✖️ Bekor qilish", "menu:home", "danger"),
              ],
            ],
          },
        });
        return;
      }

      if (draft.editingWatchId) {
        await applyEditedWatchDate(ctx, draft.editingWatchId, check.date);
        return;
      }

      await showFiltersStep(ctx, check.date);
    } catch (error) {
      logger.error("BOT_MSG", "Sana kiritishda xatolik", { chatId, text, error });
      await ctx.reply("Sanani tekshirishda xatolik yuz berdi. Qaytadan urinib ko'ring.");
    }
  });
}
