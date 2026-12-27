# MerkleGuard — Setup Guide

This file covers every step needed to go from a fresh clone to a running application with accounts and cloud storage.

---

## 1. Run the Supabase Schema

1. Go to [https://supabase.com](https://supabase.com) and open your project.
2. In the left sidebar click **SQL Editor → New Query**.
3. Open `supabase/schema.sql` from this repository, copy the entire contents, paste into the editor, and click **Run**.
4. The script is idempotent — safe to re-run after any schema change.

**What the schema creates:**
- Table `datasets` — dataset metadata per user, with RLS
- Table `integrity_reports` — comparison results per user, with RLS
- RLS policies on both tables (each user reads/writes only their own rows)
- Storage bucket `user-files` (private) with per-user folder policies (`{user_id}/{dataset_id}`)
- Trigger `datasets_set_updated_at` — auto-sets `updated_at` on every row edit
- Function `delete_my_account()` — SECURITY DEFINER, deletes the calling user's `auth.users` row (cascades to all data); EXECUTE granted to `authenticated` only, revoked from `public` and `anon`

---

## 2. Enable Email Authentication

1. In Supabase go to **Authentication → Providers**.
2. Make sure **Email** is enabled (it is by default).
3. Under **Authentication → Settings**:
   - Set **"Confirm email"** to **Enabled** (required for the confirmation-email flow).
   - Optionally set a custom "Site name" that appears in emails.

**Note on the free-tier email sender:**
Supabase's built-in email provider has a low hourly send limit on the free tier (around 2 emails/hour). For production or demos with more users, add a custom SMTP provider:
- Go to **Project Settings → Auth → SMTP Settings**
- Use any SMTP service (SendGrid, Mailgun, Resend, etc.) — most have free tiers with higher limits
- Enter Host, Port, Username, Password, and Sender name
- Save and test with a sign-up flow

---

## 3. Configure Allowed URLs (REQUIRED — sign-in and email links fail without this)

Supabase blocks redirects to unregistered origins.

1. In Supabase go to **Authentication → URL Configuration**.
2. Set **Site URL** to your primary domain:
   - For GitHub Pages: `https://asad1921.github.io/merkleguard`
   - For local dev only: `http://localhost:8080`
3. Under **Redirect URLs** add all of these:
   - `https://asad1921.github.io/merkleguard`
   - `http://localhost:8080`

> If you skip this, password-reset emails and confirmation links redirect to a blocked URL and will not work.

---

## 4. Run Locally

Requires **Python 3** (or any static file server). Web Crypto needs `localhost` — `file://` will fail in Chromium browsers.

```bash
# From the project root (MerkleGuard/)
python -m http.server 8080
# → open http://localhost:8080
```

---

## 5. Run the Test Suite

Requires **Node.js 20+**:

```bash
node tests/run-all.mjs
```

Expected: all suites pass. The cross-language parity checks are skipped if `cpp/merkleguard_cli` is not compiled.

**Install Node.js:** download from [https://nodejs.org](https://nodejs.org) (LTS). After install:
```bash
node --version   # should print v20.x.x or higher
```

---

## 6. Deploy to GitHub Pages

1. Push to GitHub: `git push origin main`
2. In the GitHub repository go to **Settings → Pages**.
3. Source: **Deploy from a branch**, branch `main`, folder `/` (root).
4. Click **Save**. Site publishes at `https://asad1921.github.io/merkleguard` within ~1 minute.
5. Add that URL to Supabase **Authentication → URL Configuration** (see step 3).

No build step is required — the app is pure HTML/CSS/ES6 modules.

---

## 7. Compile the C++ CLI (optional)

From inside `cpp/`:

```bash
g++ -std=c++17 -O2 -Wall -Wextra -Werror \
  sha256.cpp merkle_tree.cpp proof.cpp integrity_checker.cpp main.cpp \
  -o merkleguard_cli
```

Then re-run `node tests/run-all.mjs` — the parity checks will run automatically.

---

## Summary of Manual Steps

| Step | Where | Required? |
|------|--------|-----------|
| Run `supabase/schema.sql` | Supabase SQL Editor | **Yes** — accounts and saving fail without it |
| Enable Email auth + Confirm email ON | Supabase Auth → Providers & Settings | **Yes** |
| Add Site URL + Redirect URLs | Supabase Auth → URL Configuration | **Yes** — email links fail without it |
| (Optional) Add custom SMTP | Supabase Project Settings → Auth → SMTP | Recommended for demos |
| Install Node.js 20+ | nodejs.org | For tests only |
| Push to GitHub, enable Pages | GitHub Settings | For public deployment |
| Compile C++ CLI | `cpp/` with g++ | For parity tests only |
