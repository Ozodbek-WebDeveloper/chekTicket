/**
 * Telegram bot instansiyasini yaratadi, kiruvchi/chiquvchi so'rovlarni loglaydi va handlerlarni ulaydi.
 */
import { Bot } from "node-telegram-bot-api";
import { config } from "../config/env.js";
import { markUserBlocked, recordUserActivity } from "../service/user.service.js";
import { logger } from "../utils/logger.js";
import { registerCallbackHandler } from "./handlers/callback.handler.js";
import { registerCommandHandlers } from "./handlers/commands.handler.js";
import { registerMessageHandler } from "./handlers/message.handler.js";

function summarizeIncomingUpdate(ctx) {
  const from = ctx.from;
  const user = from
    ? {
        userId: from.id,
        ...(from.username ? { username: from.username } : {}),
        ...(from.first_name ? { firstName: from.first_name } : {}),
      }
    : undefined;

  if (ctx.callbackQuery) {
    return {
      type: "callback_query",
      payload: ctx.callbackQuery.data || "",
      user,
    };
  }
  if (ctx.message?.text) {
    const text = ctx.message.text.trim();
    return {
      type: text.startsWith("/") ? "command" : "message",
      payload: text.slice(0, 120),
      user,
    };
  }
  const kind = Object.keys(ctx.update).find((k) => k !== "update_id") || "unknown";
  return { type: kind, payload: "", user };
}

function instrumentTelegramApi(api) {
  const originalRequest = api.request.bind(api);

  api.request = async (method, params, signal) => {
    const startedAt = Date.now();
    try {
      const result = await originalRequest(method, params, signal);
      const durationMs = Date.now() - startedAt;

      if (method === "getUpdates") {
        if (Array.isArray(result) && result.length > 0) {
          logger.debug("TG_POLL", `Received ${result.length} updates (${durationMs}ms)`);
        }
        return result;
      }

      logger.info("TG_OUT", `${method} OK (${durationMs}ms)`, {
        ...(params?.chat_id !== undefined ? { chatId: params.chat_id } : {}),
        ...(params?.message_id !== undefined ? { messageId: params.message_id } : {}),
      });
      return result;
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      logger.error("TG_OUT_ERR", `${method} FAILED (${durationMs}ms)`, {
        ...(params?.chat_id !== undefined ? { chatId: params.chat_id } : {}),
        error,
      });
      throw error;
    }
  };
}

export function createTicketBot() {
  if (!config.telegram.botToken) {
    throw new Error("TELEGRAM_BOT_TOKEN .env faylda kiritilmagan.");
  }

  const bot = new Bot(config.telegram.botToken);
  instrumentTelegramApi(bot.api);

  bot.use(async (ctx, next) => {
    const startedAt = Date.now();
    const info = summarizeIncomingUpdate(ctx);
    const isKickedEvent = ctx.update.my_chat_member?.new_chat_member?.status === "kicked";
    if (!isKickedEvent) {
      await recordUserActivity(ctx.from).catch((err) => {
        logger.warn("USER", "ACTIVITY_RECORD_ERR", { error: err });
      });
    }
    logger.info("TG_IN", `${info.type}`, {
      updateId: ctx.update.update_id,
      chatId: ctx.chatId,
      ...(info.payload ? { payload: info.payload } : {}),
      ...(info.user ? { user: info.user } : {}),
    });

    try {
      await next();
      logger.debug("TG_IN_DONE", `${info.type} (${Date.now() - startedAt}ms)`, {
        updateId: ctx.update.update_id,
        chatId: ctx.chatId,
      });
    } catch (error) {
      logger.error("TG_IN_ERR", `${info.type} FAILED (${Date.now() - startedAt}ms)`, {
        updateId: ctx.update.update_id,
        chatId: ctx.chatId,
        error,
      });
      throw error;
    }
  });

  bot.catch((err, ctx) => {
    logger.error("TG_BOT_ERR", "Unhandled update error", {
      updateId: ctx?.update?.update_id,
      chatId: ctx?.chatId,
      error: err,
    });
  });

  bot.on("my_chat_member", async (ctx) => {
    const status = ctx.update.my_chat_member?.new_chat_member?.status;
    if (status === "kicked" && ctx.chatId) {
      await markUserBlocked(ctx.chatId);
    }
  });

  registerCommandHandlers(bot);
  registerCallbackHandler(bot);
  registerMessageHandler(bot);

  return bot;
}
