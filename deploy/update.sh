#!/usr/bin/env bash
# Run on the VPS as the app user:  bash deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
pnpm install --frozen-lockfile --prod=false
pnpm --filter @fleet/api typecheck
pnpm --filter @fleet/tracker typecheck
pnpm migrate
pm2 reload deploy/pm2/ecosystem.config.cjs --update-env
pm2 save
curl -fsS http://127.0.0.1:3000/health/ready && echo