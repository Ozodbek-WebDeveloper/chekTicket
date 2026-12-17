# Chipta Kuzatuv Telegram Bot

Avtobus va poyezd chiptalarida bo'sh o'rin chiqishini davriy tekshiruvchi va Telegram orqali tezkor xabar yuboruvchi bot.

## Talablar

- **Node.js** `>= 20.0.0` (LTS v20 yoki v22 tavsiya etiladi)
- **PM2** (`npm install -g pm2`)

## Serverga o'rnatish (PM2 bilan)

1. Loyihani serverga yuklang (`git clone` yoki `scp`/`rsync`):
   ```bash
   cd /var/www/checkTicket
   npm ci --omit=dev
   ```

2. `.env` faylini yarating va to'ldiring:
   ```bash
   cp .env.example .env
   nano .env
   ```
   Majburiy maydonlar:
   - `TELEGRAM_BOT_TOKEN` — `@BotFather` dan olingan bot tokeni
   - `ADMIN_CHAT_ID` — admin Telegram chat ID (bir nechta bo'lsa vergul bilan)

   Asosiy sozlamalar:
   - `CRON_SCHEDULE=*/5 * * * *` — tekshiruv oralig'i
   - `CRON_CONCURRENCY=4` — bir vaqtda parallel tekshiriladigan yo'nalishlar soni
   - `MAX_WATCHES_PER_USER=5` — bitta foydalanuvchi uchun maksimal kuzatuvlar soni
   - `ATTO_TIMEOUT_MS=20000` va `ATTO_MAX_RETRIES=2` — API kutish va qayta urinish soni
   - `LOG_RETENTION_DAYS=14` — kunlik log fayllarni saqlash muddati

3. Agar lokal kompyuteringizda mavjud kuzatuvlar/foydalanuvchilar bo'lsa (`data/watches.json`, `data/users.json`), ularni ham serverdagi `data/` papkasiga nusxalang.

4. PM2 orqali ishga tushiring:
   ```bash
   npm run pm2:start
   pm2 save
   ```
   Server qayta yonganda avtomatik ishga tushishi uchun (1 marta bajariladi):
   ```bash
   pm2 startup
   ```
   *(PM2 chiqargan buyruqni nusxalab terminalda bajaring.)*

> **Muhim:** Bot polling va cron bilan ishlagani uchun `ecosystem.config.cjs` da `instances: 1` va `exec_mode: "fork"` qoldirilishi shart (aks holda Telegram `409 Conflict` va takroriy xabarlar chiqadi).

## Kundalik boshqaruv

- Holatni ko'rish: `pm2 status`
- PM2 loglari: `npm run pm2:logs`
- Yangilanishdan keyin qayta ishga tushirish:
  ```bash
  npm ci --omit=dev
  npm run pm2:restart
  ```
- To'xtatish: `npm run pm2:stop`

## Fayllar va loglar

- `data/watches.json` — faol va pauzadagi kuzatuvlar
- `data/users.json` — bot foydalanuvchilari va bloklash holati
- `logs/app-YYYY-MM-DD.log` — barcha kiruvchi/chiquvchi so'rovlar logi
- `logs/error-YYYY-MM-DD.log` — faqat ogohlantirish va xatoliklar logi

## Testlar

```bash
npm test
```
