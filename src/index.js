/**
 * Ilovaning asosiy kirish nuqtasi: Telegram bot polling, cron tekshiruvchi va graceful shutdown ni boshqaradi.
 */
import cron from "node-cron";
import { createTicketBot } from "./bot/index.js";
import { startCheckTicketsJob } from "./jobs/checkTickets.job.js";
import { syncUsersFromWatches } from "./service/user.service.js";
import { closeLogger, logger } from "./utils/logger.js";

const bot = createTicketBot();
void syncUsersFromWatches(bot.api).catch((error) => {
  logger.warn("USER", "STARTUP_SYNC_ERR", { error });
});
startCheckTicketsJob(bot.api);

bot.api
  .setMyCommands({
    commands: [
      { command: "start", description: "Bosh menyu" },
      { command: "new", description: "Yangi chipta kuzatuvi" },
      { command: "bus", description: "Avtobus kuzatuvi" },
      { command: "train", description: "Poyezd kuzatuvi" },
      { command: "list", description: "Faol kuzatuvlarim" },
      { command: "help", description: "Yordam" },
    ],
  })
  .catch((error) => {
    logger.warn("APP", "Telegram buyruqlarini o'rnatib bo'lmadi", { error });
  });

bot.startPolling().catch(async (error) => {
  logger.error("APP", "Telegram polling to'xtadi", { error });
  await closeLogger();
  process.exit(1);
});

logger.info("APP", "Telegram bot ishga tushdi");

async function handleShutdown(signal) {
  logger.info("APP", `${signal} qabul qilindi, bot va cron to'xtatilmoqda`);
  bot.stop();
  await cron.shutdown();
  await closeLogger();
  process.exit(0);
}

process.on("SIGINT", () => void handleShutdown("SIGINT"));
process.on("SIGTERM", () => void handleShutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
  logger.error("PROCESS", "unhandledRejection", { error: reason });
});

process.on("uncaughtException", async (error) => {
  logger.error("PROCESS", "uncaughtException", { error });
  await closeLogger();
  process.exit(1);
});
