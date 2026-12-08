/**
 * کانفیگ PM2 — جایگزین systemd اگر PM2 را ترجیح می‌دهید.
 *   npm i -g pm2
 *   pm2 start deploy/ecosystem.config.cjs
 *   pm2 save && pm2 startup
 */
module.exports = {
  apps: [
    {
      name: 'clinic',
      script: 'server/index.js',
      cwd: '/opt/clinic',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '400M',
      max_restarts: 20,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 4321,
        TRUST_PROXY: '1',
      },
      error_file: '/var/log/clinic/error.log',
      out_file: '/var/log/clinic/out.log',
      time: true,
    },
  ],
};