// pm2 start deploy/pm2/ecosystem.config.cjs && pm2 save
// Both processes run from the repository root and read its .env file.
const path = require('node:path');
const cwd = path.resolve(__dirname, '../..');
const common = { cwd, interpreter: 'node', interpreter_args: '--import tsx', autorestart: true, max_restarts: 20, restart_delay: 3000, env: { NODE_ENV: 'production' } };
module.exports = {
  apps: [
    // Run exactly ONE instance: the address lookup queue and its limiter live in memory.
    { ...common, name: 'ri-api', script: 'services/api/src/server.ts', instances: 1, exec_mode: 'fork' },
    { ...common, name: 'ri-tracker', script: 'services/tracker/src/server.ts', instances: 1, exec_mode: 'fork' },
  ],
};