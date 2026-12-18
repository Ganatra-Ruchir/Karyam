# Karyam on Azure

Production setup since 2026-12-03. Sized for ~10 concurrent users at the lowest cost that stays responsive.

## What runs where

| Piece | Azure resource | Notes |
|---|---|---|
| App Service plan | `karyam-plan-cin` (B1 Linux, **Central India**) | 1 vCPU, 1.75 GB RAM, ~₹1,100 / ~$13 a month. Hosts both apps below. |
| Backend (API + Socket.IO) | Web app `karyam-erp-api` → https://karyam-erp-api.azurewebsites.net | Node 22, Always On, WebSockets on, HTTPS only, startup `node dist/server.js`, health check `/api/health/ready`. |
| Frontend (Next.js) | Web app `karyam-erp` → https://karyam-erp.azurewebsites.net | Node 22 standalone server, startup `node server.js`. |
| Database | MongoDB Atlas cluster `kaierp` (database `test`) | Unchanged. Same cluster the local `backend/.env` points at — local development writes to production. |
| Uploads | `/home/data/uploads` on the backend app | Persistent App Service storage; survives redeploys (`UPLOADS_DIR`). |

Resource group: `karyam-rg`, subscription "Azure subscription 1". No Redis (one server, in-memory caches are enough at this size; add Azure Cache for Redis only if you scale to 2+ instances).

## Configuration (backend app settings)

Set in the portal (App Service → Settings → Environment variables) or with `az webapp config appsettings set`.

- `MONGO_URI`, `JWT_SECRET` — copied from the old `karyam-api` app.
- `STATUTORY_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, `POLICY_ENCRYPTION_KEY`, `POLICY_OTP_SECRET` — generated at setup. **Back these up somewhere safe (a password manager).** Losing `STATUTORY_ENCRYPTION_KEY` makes stored Aadhaar/PAN/bank numbers unreadable; losing `MFA_ENCRYPTION_KEY` forces every user to re-enrol two-factor sign-in. Never rotate them casually.
- `NODE_ENV=production`, `UPLOADS_DIR=/home/data/uploads`, `ORG_TIME_ZONE=Asia/Kolkata`.
- `CORS_ORIGIN` / `FRONTEND_URL` — the frontend origins (add the custom domain when it moves).
- `ALLOWED_EMAIL_DOMAINS=elixirindia.org,kaizenithtechnologies.com` — who may sign up / be created.
- Not configured yet (features stay off until set): `SMTP_HOST/PORT/USER/PASS/FROM` (password-reset and notification emails), `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI` (calendar sync), `SLACK_WEBHOOK_URL`, `TEAMS_WEBHOOK_URL`.

The frontend's only setting is build-time: `NEXT_PUBLIC_API_URL=https://karyam-erp-api.azurewebsites.net`.

## Deploying a new version (manual, from a Windows machine with `az login`)

Backend:
```powershell
cd backend; npm ci; npm run build
# stage dist, templates, scripts, src/constants, package*.json; then in the stage:
npm ci --omit=dev
tar.exe -a -cf api.zip -C <stage> .
az webapp deploy -g karyam-rg -n karyam-erp-api --src-path api.zip --type zip --restart true
```

Frontend:
```powershell
cd frontend; $env:NEXT_PUBLIC_API_URL="https://karyam-erp-api.azurewebsites.net"; npx next build
# stage = .next/standalone + .next/static (as .next/static) + public; delete any .env* in the stage
tar.exe -a -cf web.zip -C <stage> .
az webapp deploy -g karyam-rg -n karyam-erp --src-path web.zip --type zip --restart true
```

Automatic deploys on push to `main` (GitHub Actions) are not set up yet: they need a deploy credential stored in GitHub (either publish profiles or an OIDC service principal). That step needs your explicit go-ahead.

## Database maintenance scripts

Run from `backend/` with `MONGO_URI` set in the shell (they default to dry runs; `--apply` writes; with `NODE_ENV=production` they also need `--i-know`):
- `node scripts/seedAllPermissions.js` — sync the permission catalog (run after adding permissions).
- `node scripts/grantSplitMoneyPermissions.js` — done 2026-12-03 (2 roles + 1 user updated).
- `node scripts/migrateTeamMemberDepartments.js` — nothing to link yet; one member is in "Programme", which has no Department record.

## Custom domain (karyam.elixirindia.org)

It still points at Vercel (old frontend). To move it to Azure, at the elixirindia.org DNS registrar:
1. Change the `karyam` CNAME to `karyam-erp.azurewebsites.net`.
2. Add the TXT record `asuid.karyam` with the app's domain verification ID (`az webapp show -g karyam-rg -n karyam-erp --query customDomainVerificationId -o tsv`).
3. Then: `az webapp config hostname add -g karyam-rg --webapp-name karyam-erp --hostname karyam.elixirindia.org` and create the free managed certificate (`az webapp config ssl create ... --hostname karyam.elixirindia.org`, then bind it).
4. Add `https://karyam.elixirindia.org` to the backend `CORS_ORIGIN` (already present) and set `FRONTEND_URL` to it.

## Other Azure resources in the subscription

- `karyam-api` + plan `ASP-karyamrg-bc5c` (B1, Southeast Asia) — the old, broken Karyam backend. Superseded; can be deleted to save ~$13/month.
- `elixir-vm` (Central India) — hosts a separate older Elixir website/admin app (nginx + PM2 `elixir-backend`), **not** Karyam. Left untouched. Its SSH port is open to the internet.
