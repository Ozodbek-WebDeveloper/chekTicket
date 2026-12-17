/**
 * Telegram slash buyruqlarini (/start, /new, /bus, /train, /list, /stats, /help) ro'yxatdan o'tkazadi.
 */
import { markUserUnblocked } from "../../service/user.service.js";
import { clearDraft, resetDraft } from "../state/draftStore.js";
import {
  showAdminStats,
  showHelpMessage,
  showLocationsStep,
  showMainMenu,
  showRailwayStationsStep,
  showTransportPicker,
  showWatchesList,
} from "../ui/views.js";

export function registerCommandHandlers(bot) {
  bot.command("start", async (ctx) => {
    clearDraft(ctx.chatId);
    await markUserUnblocked(ctx.chatId);
    await showMainMenu(ctx);
  });

  bot.command("new", async (ctx) => {
    clearDraft(ctx.chatId);
    await showTransportPicker(ctx);
  });

  bot.command("bus", async (ctx) => {
    resetDraft(ctx.chatId, { transportType: "bus" });
    await showLocationsStep(ctx, "from");
  });

  bot.command("train", async (ctx) => {
    resetDraft(ctx.chatId, { transportType: "train" });
    await showRailwayStationsStep(ctx, "from", 0);
  });

  bot.command("list", async (ctx) => {
    await showWatchesList(ctx);
  });

  bot.command("stats", async (ctx) => {
    await showAdminStats(ctx);
  });

  bot.command("help", async (ctx) => {
    await showHelpMessage(ctx);
  });
}
