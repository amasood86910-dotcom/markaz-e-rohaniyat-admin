# Markaz Admin – web panel + database for the Lite app

One small Node program. **No npm install, no external packages.** The database is a single SQLite file (`data/markaz.db`).
It does three things: (1) you edit every section of the app here, (2) you press **Publish**, (3) the app downloads the result from `/content.json`.
Your 7 forms are NOT touched: they keep opening from your own site and keep their own database.

## What you can manage
Daily message · About Khanqah · Murshid biography · Wazaif · Silsila steps (counters) · Library · Media links · Announcements/events · Forms list · Amaliyat · Bayat · Taweezat · Murshid photo gallery (image upload) · Bank/donation details · Quran translation · Hijri date anchors.
Edits are saved as a **draft**. The app sees nothing until a publisher presses **Publish**. Every publish is a numbered version; **Roll back** is one click.
Religious text rule: nothing is pre-filled. Wazaif stay "unverified" in the app until you tick *Verified* and name the source.

## Security built in
- Password (scrypt, min 12 chars) **plus mandatory 2-step code** (Google/Microsoft Authenticator, Authy). A code cannot be reused.
- 5 wrong attempts lock the account (15 min, growing); per-IP rate limits; same error for wrong user/password.
- Session cookie: HttpOnly, SameSite=Strict, Secure; 30 min idle / 12 h maximum; CSRF token + Origin check on every change.
- Roles: **editor** (edit drafts, upload) · **publisher** (also publish/rollback/delete images) · **owner** (also users + audit log). The last owner cannot be removed.
- All input validated: https-only links, length limits, control/bidi characters removed. The UI never inserts HTML.
- Images: only real JPG/PNG/WebP (checked by file content), 3 MB max, random file names, served sandboxed. SVG is refused.
- Audit log: every login, edit, publish, upload and user change; hash-chained so tampering is detected; database triggers block edits/deletes. 2-step secrets are encrypted in the database.
- Strict Content-Security-Policy (no inline scripts), HTTPS required, no third-party requests.

## Install on GoDaddy (cPanel "Setup Node.js App")
**Check first:** cPanel → *Setup Node.js App* → the version list must include **Node 22.13 or newer**. If it does not, this panel cannot run on that hosting plan (use a GoDaddy VPS, or ask support to enable Node 22).
1. Create a subdomain, e.g. `admin.markazerohaniyat.com` (HTTPS/AutoSSL must be active).
2. Upload and unzip this folder to `/home/<user>/markaz-admin` (**outside** `public_html`).
3. *Setup Node.js App* → Create: Node 22.x, Application root `markaz-admin`, Application URL = the subdomain, Startup file `index.js`.
4. Environment variables (same screen):
   - `PUBLIC_URL` = `https://admin.markazerohaniyat.com`
   - `DATA_DIR` = `/home/<user>/markaz-data` (outside the code folder, so updates never touch your data)
   - `MARKAZ_KEY` = 64 random hex characters (generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). **Write it down; without it the 2-step secrets cannot be decrypted.**
5. In the cPanel Terminal (the command with the `source …/activate` line is shown on the Node.js App screen), run once:
   `node scripts/create-admin.js yourname owner` (asks for the password).
6. Press **Run / Restart**, open the subdomain, sign in. First sign-in shows the 2-step key: add it to your authenticator, enter the 6-digit code.
7. The first start fills the draft from `seed/content.json` (your current app defaults). Review, then **Publish**.

## Connect the app (choose one)
- **A. Direct (recommended):** in the app's `www/index.html` set `CONTENT_URL="https://admin.markazerohaniyat.com/content.json"`, rebuild the APK once. After that every Publish reaches phones by itself.
- **B. Keep the current address:** on the Dashboard use *Open live content.json*, save it, upload it to `markazerohaniyat.com/app/content.json`. No APK change, but you upload after every publish.

## Daily use / backup
- Back up two things: the `DATA_DIR` folder (the database, including images) and your `MARKAZ_KEY`. Copy `markaz.db` (+ `markaz.db-wal` if present) while the app is stopped or use cPanel Backup.
- Lost 2-step phone: another owner uses *Users → Reset 2-step*. Only owner locked out: stop the app and run `node scripts/create-admin.js newowner owner`.
- Re-import a content.json into the draft: `node scripts/import-content.js file.json`.

## Local test
`ALLOW_INSECURE_HTTP=1 PORT=3000 node index.js` (never use that flag online) · `npm test` runs 41 automated checks (login, 2-step, lockout, CSRF, roles, validation, upload, publish/rollback, audit).

## Honest limits
- Tested here: all 41 automated checks and a real browser run (sign-in with 2-step, edit, save, publish, public file). **Not yet run on your GoDaddy server**, so cPanel specifics (Node version, env-var screen, Passenger proxy) may need small adjustments. The panel trusts `X-Forwarded-Proto/For` from the host proxy (`TRUST_PROXY=0` turns that off).
- The 2-step setup shows the key as text (no QR image), because the panel has no external libraries. Authenticator apps accept "enter a setup key".
- Quran/Hadith text in the app comes from third-party sources, not from this panel. Have a scholar verify wazaif, amaliyat, taweezat and bayat text before ticking *Verified*.
- Push notifications, donation payments and user accounts for mureeds are not part of the Lite app and not in this panel.
