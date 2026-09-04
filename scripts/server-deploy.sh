#!/usr/bin/env bash

set -euo pipefail

APP_DIR="/var/www/AIMJ"

cd "$APP_DIR"

echo "[1/5] Pull latest code..."
git pull origin main

echo "[2/5] Install dependencies..."
npm install

echo "[3/5] Ensure database schema..."
npm run db:init

echo "[4/5] Build production bundle..."
npm run build

echo "[5/5] Reload PM2 app and analysis worker..."
pm2 startOrReload ecosystem.config.cjs

echo "Done."
