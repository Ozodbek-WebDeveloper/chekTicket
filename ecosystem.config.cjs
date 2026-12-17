/**
 * PM2 production jarayon menejeri uchun konfiguratsiya (Telegram polling va cron uchun 1 ta instance).
 */
module.exports = {
  apps: [
    {
      name: "checkticket-bot",
      script: "./src/index.js",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "300M",
      kill_timeout: 5000,
      wait_ready: false,
      env: {
        NODE_ENV: "development",
      },
      env_production: {
        NODE_ENV: "production",
      },
      out_file: "./logs/pm2-out.log",
      error_file: "./logs/pm2-error.log",
      merge_logs: true,
      time: true,
    },
  ],
};
