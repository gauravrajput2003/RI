# Deploying: web on Vercel, API + tracker + database on a Hostinger VPS

```
Browser ──https──> app.example.com  (Vercel, static web build)
Browser/Mobile ──https/wss──> api.example.com ──Nginx──> API :3000 ──> PostgreSQL/PostGIS
GPS devices ──raw TCP──> gps.example.com:5001 ──> tracker ──> PostgreSQL + API (live updates)
```

Replace `example.com` everywhere with your domain. Run the server commands as a normal sudo user, not root.

## 1. DNS (Hostinger hPanel -> Domains -> DNS)
| Type | Name | Value |
|---|---|---|
| A | `api` | VPS public IP |
| A | `gps` | VPS public IP (no proxy/CDN in front: this is raw TCP) |
| CNAME | `app` | the target Vercel shows when you add the domain (step 7) |

## 2. Prepare the VPS (Ubuntu 22.04/24.04)
```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install nginx certbot python3-certbot-nginx git ufw curl ca-certificates docker.io docker-compose-v2
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt -y install nodejs
sudo corepack enable && corepack prepare pnpm@9.15.4 --activate
sudo npm i -g pm2
```
Firewall: **only** SSH, web and the tracker port. Do not open 3000 or 5432.
```bash
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 5001/tcp
sudo ufw enable
```
Also open TCP 5001 in the Hostinger panel firewall (VPS -> Security -> Firewall), if one is attached.

## 3. Code, database, configuration
```bash
sudo mkdir -p /srv/ri && sudo chown $USER /srv/ri
git clone https://github.com/gauravrajput2003/RI.git /srv/ri && cd /srv/ri
cp deploy/production.env.example .env && chmod 600 .env && nano .env   # fill every CHANGE_ME
```
Generate each secret separately with `openssl rand -hex 48` (JWT_SECRET, JWT_REFRESH_SECRET, INTERNAL_TRACKER_SECRET) and a
database password. Put the Geoapify key in `.env` only.
```bash
POSTGRES_PASSWORD='<same password as in DATABASE_URL>' docker compose -f deploy/docker-compose.postgres.yml up -d
pnpm install --frozen-lockfile --prod=false
pnpm migrate
```

### Keeping your existing data (recommended)
Restore a copy of the current (Render) database **before** `pnpm migrate`; migrate then only applies what is missing.
```bash
pg_dump -Fc --no-owner --no-acl "<Render external DATABASE_URL>" -f ri.dump        # from any machine
pg_restore --no-owner --no-acl -d "postgresql://fleet:<password>@127.0.0.1:5432/fleet" ri.dump
```
Reuse the old `ACCOUNT_PASSWORD_ENCRYPTION_KEY` if you had one. Existing logins stop working once because the JWT
secrets are new: sign in again.

## 4. Start API and tracker
```bash
pm2 start deploy/pm2/ecosystem.config.cjs && pm2 save
pm2 startup        # run the command it prints, then: pm2 save
curl -s http://127.0.0.1:3000/health/ready
```
Run exactly one API instance (the address-lookup queue is in memory).

## 5. HTTPS reverse proxy
```bash
sudo cp deploy/nginx/api.conf /etc/nginx/sites-available/ri-api
sudo sed -i 's/api.example.com/api.YOURDOMAIN/' /etc/nginx/sites-available/ri-api
sudo ln -s /etc/nginx/sites-available/ri-api /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d api.YOURDOMAIN
curl -s https://api.YOURDOMAIN/health/ready
```

## 6. Point the GPS devices at the tracker
Send by SMS to each tracker (GT06/Concox):
```
SERVER,1,gps.YOURDOMAIN,5001,0#
```
If the firmware does not accept a domain name, use `SERVER,0,<VPS IP>,5001,0#`. Check with `pm2 logs ri-tracker`
(look for "tracker socket opened" and "tracker packet received").

## 7. Web on Vercel
1. Vercel -> Add New Project -> import the GitHub repository.
2. **Root Directory:** `apps/web`, and enable **Include source files outside of the Root Directory**.
   `apps/web/vercel.json` already sets the install/build commands, output `dist` and the SPA rewrite.
3. Environment variables (Production):
   - `VITE_API_URL` = `https://api.YOURDOMAIN/api/v1`
   - `VITE_SOCKET_URL` = `https://api.YOURDOMAIN`
4. Deploy, then add the domain `app.YOURDOMAIN` (Project -> Domains) and create the CNAME shown in step 1.
5. On the VPS set `CORS_ORIGINS=https://app.YOURDOMAIN` (add any other exact origin you use, e.g. a Vercel preview URL) and
   `pm2 restart ri-api --update-env`. A mismatch shows up as a CORS error in the browser.

## 8. Mobile app
Build with `EXPO_PUBLIC_API_URL=https://api.YOURDOMAIN/api/v1` and `EXPO_PUBLIC_SOCKET_URL=https://api.YOURDOMAIN`.
Native builds are not subject to CORS. Expo web (browser) is: add its origin to `CORS_ORIGINS`.

## 9. Updating later
```bash
cd /srv/ri && bash deploy/update.sh
```

## 10. Housekeeping
- Daily backup: `0 3 * * * docker exec $(docker ps -qf name=postgres) pg_dump -U fleet -Fc fleet > /srv/backups/fleet-$(date +\%F).dump`
  (create `/srv/backups`, copy backups off the server, and delete old ones).
- SSH: use key login, disable password login, keep `ufw` enabled, enable unattended security upgrades.
- Never commit `.env`. Rotate any key that has been pasted into a chat or a screenshot.
- Logs: `pm2 logs`, `sudo tail -f /var/log/nginx/error.log`. The API never logs provider keys.

## Quick checks
| Check | Command |
|---|---|
| API alive | `curl https://api.YOURDOMAIN/health/ready` |
| Tracker listening | `ss -ltnp \| grep 5001` |
| Tracker reachable from outside | `nc -vz gps.YOURDOMAIN 5001` (from your PC) |
| Processes | `pm2 status` |