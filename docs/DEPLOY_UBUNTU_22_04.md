# AIMJ Deployment Guide for Ubuntu 22.04

This guide targets a fresh Ubuntu 22.04 server such as your ECS instance.

## 1. Install base packages

```bash
sudo apt update
sudo apt install -y curl git nginx build-essential ffmpeg
```

## 2. Install Node.js 20

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

## 3. Install PM2

```bash
sudo npm install -g pm2
pm2 -v
```

## 4. Optional: install PostgreSQL on the same server

If you do not already have a remote PostgreSQL database, you can place it on this same server.

```bash
sudo apt install -y postgresql postgresql-contrib
sudo systemctl enable postgresql
sudo systemctl start postgresql
```

Create the database and account:

```bash
sudo -u postgres psql
```

Then run inside `psql`:

```sql
CREATE DATABASE aimj;
CREATE USER aimj_user WITH ENCRYPTED PASSWORD 'change_this_to_a_strong_password';
GRANT ALL PRIVILEGES ON DATABASE aimj TO aimj_user;
\c aimj
ALTER SCHEMA public OWNER TO aimj_user;
GRANT ALL ON SCHEMA public TO aimj_user;
\q
```

Your `DATABASE_URL` will then look like:

```bash
postgresql://aimj_user:change_this_to_a_strong_password@127.0.0.1:5432/aimj
```

## 5. Clone the project

```bash
sudo mkdir -p /var/www
sudo chown -R $USER:$USER /var/www
cd /var/www
git clone git@github.com:LIHAITAO-1/AIMJ.git aimj
cd /var/www/aimj
```

If the server does not have GitHub SSH access configured, use HTTPS instead:

```bash
git clone https://github.com/LIHAITAO-1/AIMJ.git aimj
```

## 6. Create the production env file

```bash
cp .env.example .env.local
nano .env.local
```

At minimum, configure these values:

```env
NODE_ENV=production
AUTH_SECRET=replace_with_a_long_random_secret
DATABASE_URL=postgresql://aimj_user:change_this_to_a_strong_password@127.0.0.1:5432/aimj
DATABASE_SSL=false
SESSION_COOKIE_SECURE=false
```

Generate a strong secret with:

```bash
openssl rand -hex 32
```

Also fill in any AI provider keys your project needs, such as:

- `VOLC_ACCESS_KEY_ID`
- `VOLC_SECRET_ACCESS_KEY`
- `DEEPSEEK_API_KEY`
- `BLOB_READ_WRITE_TOKEN`
- any `MINIMAX_*` variables you actually use
- `AUTO_VIDEO_WORKER_TOKEN`，Web 服务和视频 worker 使用同一个随机值
- `AUTO_MEDIA_ENABLED=true`，启用成片导出与技术质检
- `AUTO_REVIEW_API_URL`、`AUTO_REVIEW_API_KEY`、`AUTO_REVIEW_MODEL`，按需启用 AI 抽帧质检

## 7. Install dependencies and build

```bash
cd /var/www/aimj
npm install
npm run db:init
npm run build
```

Check the app locally before putting it behind Nginx:

```bash
npx next start -p 3000 -H 127.0.0.1
```

Open another shell and test:

```bash
curl http://127.0.0.1:3000/api/health
```

Stop the manual process after the check.

## 8. Start with PM2

```bash
cd /var/www/aimj
pm2 start ecosystem.config.cjs
pm2 status

该配置会同时启动 `aimj-auto-analysis-worker` 和 `aimj-auto-video-worker`。视频后台队列需要 PostgreSQL 和 `AUTO_VIDEO_WORKER_TOKEN`，成片导出需要 FFmpeg 与 ffprobe。
pm2 save
pm2 startup systemd
```

Run the command printed by `pm2 startup systemd` if PM2 asks you to.

Useful PM2 commands:

```bash
pm2 restart aimj
pm2 logs aimj
pm2 stop aimj
pm2 delete aimj
```

## 9. Configure Nginx

Copy the provided config:

```bash
sudo cp deploy/nginx/aimj.conf /etc/nginx/sites-available/aimj.conf
sudo ln -sf /etc/nginx/sites-available/aimj.conf /etc/nginx/sites-enabled/aimj.conf
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
sudo systemctl enable nginx
```

## 10. Open firewall or security group

In Alibaba Cloud security group settings, allow:

- `22` for SSH
- `80` for HTTP
- `443` for HTTPS if you later add TLS

You do not need to expose port `3000` publicly when Nginx proxies to it locally.

## 11. Deploy updates later

```bash
cd /var/www/aimj
git pull origin main
npm install
npm run build
pm2 restart aimj
```

If database schema changes:

```bash
npm run db:init
```

Or use the helper script:

```bash
chmod +x scripts/server-deploy.sh
./scripts/server-deploy.sh
```

## 12. Quick checks

```bash
curl http://127.0.0.1:3000/api/health
curl http://127.0.0.1/api/health
pm2 logs aimj --lines 100
sudo journalctl -u nginx -n 100 --no-pager
```
