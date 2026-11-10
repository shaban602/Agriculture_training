# Production Setup

## Deploying to Vercel

Import this repository into Vercel with the repository root as the project root. The root `vercel.json` builds the Vite frontend, and `api/[...path].js` routes `/api/*` requests through the Express backend.

Vercel hosts the app code, not this project's MySQL database. Before deployment, provision a production MySQL database reachable from Vercel and apply all SQL migrations in order. Create an admin account by running `npm run user:create` from the `backend` directory in a secure terminal configured for that production database. Do not use the local database or local `.env` file as production configuration.

Add these environment variables in the Vercel project settings for Production:

- `NODE_ENV=production`
- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` for the production database
- `DB_SSL=true` when the database provider requires TLS, including TiDB Cloud Starter
- `SESSION_SECRET` generated with the command below
- `APP_ORIGIN` and `CORS_ORIGINS` set to the exact public origin when using a custom domain. Vercel's deployment and production URLs are also allowed automatically.
- `COOKIE_SAME_SITE=lax`
- Optional SMS delivery: `AT_API_KEY` and `AT_USERNAME`; `AT_SENDER_ID` is optional and must be approved by Africa's Talking

Redeploy after setting or changing environment variables. Keep the database credentials and session secret only in Vercel's encrypted environment-variable settings; never commit them.

The database must allow secure connections from Vercel's serverless functions. Use a provider and connection settings that meet your database's TLS and network-access requirements. Test the health endpoint at `/api/health`, then sign in with the admin account created for the production database.

## Before deployment

1. Rotate any database credential that has been shared or committed. Create a dedicated MySQL application user with access only to this database; do not deploy with the MySQL root account.
2. Apply the migrations to the production database in order: `backend/migrations/20261023_autogenerate_ids_and_order_records.sql`, `backend/migrations/20261023_add_users.sql`, and `backend/migrations/20261105_add_meeting_notices.sql`.
3. Copy `backend/.env.example` to `backend/.env`. Fill in the production database values, set `NODE_ENV=production`, and set a strong `SESSION_SECRET`. Generate one locally with:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

4. Create the first admin in an interactive terminal after the migrations are applied:

   ```powershell
   cd backend
   npm run user:create
   ```

   Password input is hidden. Admins can create trainer and Agrovet partner accounts from the User Accounts screen after signing in. Admin, trainer, and partner accounts can also be created with the command above by selecting their roles.

## HTTPS and frontend API

Point a DNS A/AAAA record for your domain at the hosting server and allow inbound TCP ports 80 and 443. Install Caddy on that server, copy `deployment/Caddyfile.example` to its Caddy configuration, replace the domain and frontend `dist` directory with the server's paths, then start/reload Caddy. Caddy obtains and renews the TLS certificate automatically when DNS and ports are correct.

Build the frontend with `VITE_API_URL=/api` (the default). Caddy serves the frontend and proxies `/api/*` to the backend, so the browser uses the same HTTPS origin. Set `APP_ORIGIN` and `CORS_ORIGINS` to the exact public origin, for example `https://training.example.com`. Keep `COOKIE_SAME_SITE=lax` for this same-origin setup. Run the backend behind Caddy, not directly on a public port.

This repository cannot obtain a public certificate on its own: a real domain and reachable hosting server are required. Do not set `NODE_ENV=production` for plain HTTP local development because production cookies are marked Secure.

## Database backups

Run the backup command on the backend host:

```powershell
cd backend
npm run backup
```

Backups are written to `backend/backups` by default and dumps older than 30 days are pruned. Set `BACKUP_DIR` and `BACKUP_RETENTION_DAYS` in the backend environment to change these settings. The generated SQL contains farmer and account data: restrict filesystem access, encrypt the disk/storage, and copy backups to a separate encrypted location. Regularly test restoring a backup into a non-production database.

## Access roles

- `admin`: full access; only admins may edit or delete records.
- `trainer`: read training data and create farmer, event, attendance, and product-adoption records. Trainers use a separate field workspace and cannot access admin account management or edit/delete tools. Admins create trainer and Agrovet partner logins from the User Accounts screen.
- `partner`: read training events and product-adoption records.

User passwords are stored as salted scrypt hashes. Sessions are signed, HttpOnly cookies, expire after eight hours, and require the configured origin for state-changing browser requests.

## Meeting notices by SMS

Trainers and admins can prepare a meeting notice from the Meeting Notices screen, select up to 50 farmers, save a draft, and explicitly review it before submitting SMS messages. The event name, date, and location are added to each personalized message. Farmers' phone numbers must use international E.164 format (for example, `+254712345678`); invalid numbers are excluded from selection. Only message farmers who have agreed to receive SMS.

SMS delivery uses Africa's Talking and is disabled until the server has `AT_API_KEY` and `AT_USERNAME` configured. For sandbox testing, use the `sandbox` username and a sandbox API key; sandbox recipients must be added to the account's test recipient list. For real SMS, use the live account username and API key, add SMS credit, and configure an approved sender ID if your account requires one. Store provider credentials only in the server's encrypted environment settings, never in frontend variables or source control. A successful submission means Africa's Talking accepted the message request; it does not guarantee delivery to the farmer's phone.

Meeting notices also let a trainer or admin select one farmer and open a prefilled WhatsApp chat. This uses the farmer's phone number in a `wa.me` link; the user must review and send the message in WhatsApp. It does not send automatically or appear as delivered in notice history. Obtain the farmer's consent before contacting them.