# Stage 19.6 — Super Admin Role, Registration Approval Workflow, Public Registration, and Contact Messaging System

**Status:** `Implementation Complete — First Super Admin Bootstrap Execution Pending`  
**Target Version:** `0.16.0` (Additive Drizzle migration `0004_stage19_6_superadmin_registration_contact.sql`, zero new npm dependencies, zero AI calls)

---

## 1. Objectives & Architectural Scope
Stage 19.6 introduces hierarchical privilege separation (`super_admin` above `admin` and `user`), a moderated public account registration workflow (`/register`), a public contact messaging system (`/contact`), and layered anti-abuse / anti-spam protections across public forms and Super Admin controls.

---

## 2. Super Admin Role & RBAC Model

### Role Hierarchy
- **`super_admin`**: Retains all `/admin` and `/api/admin/*` user-management capabilities, plus exclusive access to **Registration Requests** (`/admin/registration-requests*`, `/api/super-admin/registration-requests*`) and **Messages** (`/admin/messages*`, `/api/super-admin/messages*`), and full authority over ordinary `admin` and `user` accounts.
- **`admin`**: Retains existing `/admin` Dashboard, Users, Create User, and `/api/admin/summary` capabilities. Enforced server-side via `requireAdmin`.
- **`user`**: Workspace and document access only (`/files*`, `/api/*`); blocked from `/admin*` and `/api/admin/*` (`403`).

### Server-Side Privilege Escalation Guards (`apps/server/src/middleware/auth.js`, `services/adminService.js`)
- `requireSuperAdmin` strictly verifies active `session` + `!mustChangePassword` + `isSuperAdminRole(user.role)`, returning `403 FORBIDDEN_SUPER_ADMIN_ONLY` JSON for `/api/*` or rendering `pages/forbidden` (`403`) for HTML requests.
- Ordinary `admin` users:
  - Do **not** see `Registration Requests` or `Messages` in `admin-sidebar.ejs` or `admin-dashboard.ejs`.
  - Cannot create a `super_admin` via `/admin/users/create` (`403 SUPER_ADMIN_ASSIGNMENT_FORBIDDEN`).
  - Cannot promote an existing user to `super_admin` via `/admin/users/:id` (`403 SUPER_ADMIN_ASSIGNMENT_FORBIDDEN`).
  - Cannot modify, password-reset, disable, or delete any `super_admin` user at either route or service layer (`403 FORBIDDEN_SUPER_ADMIN_ONLY`), and `/admin/users/:id` hides management forms behind a read-only protection alert when `!canManageTarget`.
- Atomic `tx.immediate()` **Last-Super-Admin Protection** prevents disabling or deleting the final active `super_admin`, alongside existing Last-Admin Protection.

---

## 3. Controlled Super Admin Bootstrap Procedure (`scripts/bootstrap-super-admin.js`)

Because existing deployments (such as `./storage/hf-studio.db`) already have an active ordinary `admin`, `super_admin` creation is strictly excluded from `/setup`, `/register`, and `/admin/users/create`.

### Bootstrap Rules
- **Server-side administrative execution only**: Executed directly on the server host via `npm run super-admin:bootstrap` (or `node scripts/bootstrap-super-admin.js`). Never accessible via HTTP endpoints or public forms.
- **No hardcoded credentials or default passwords**: Credentials must be supplied via environment variables (`SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`), CLI flags (`--username`, `--email`, `--password`), or interactive terminal prompts. No fallback/default credentials exist.
- **Scrypt Password Hashing**: Passwords are validated (8–128 chars) and hashed using the system's scrypt configuration (`N=16384, r=8, p=1, keylen=64`).
- **Atomic Single-use Lockout**: `bootstrapSuperAdmin()` acquires an immediate write lock via `sqlite.transaction(...).immediate()`. Concurrent attempts serialize so exactly one succeeds; any subsequent invocation fails permanently (`403 SUPER_ADMIN_EXISTS`).
- **Non-destructive**: Does not delete, modify, or migrate existing ordinary `admin` accounts (e.g. `hfplays`).
- **Audit-clean**: Records `bootstrap_super_admin` in `audit_logs` with username and role only. Passwords and hashes are strictly forbidden from stdout, stderr, and audit logs.

### Environment Variables
| Variable | Description | Required |
| :--- | :--- | :--- |
| `SUPER_ADMIN_USERNAME` | Lowercase identifier (3–32 chars: `[a-z0-9._-]`) | Yes (or CLI/prompt) |
| `SUPER_ADMIN_EMAIL` | Unique administrative email address | Yes (or CLI/prompt) |
| `SUPER_ADMIN_PASSWORD` | Strong administrative password (min 8 chars) | Yes (or CLI/prompt) |
| `SUPER_ADMIN_DISPLAY_NAME` | Human-friendly display name (default: `Super Administrator`) | No |
| `HF_STUDIO_BOOTSTRAP_SECRET` | Optional bootstrap secret if configured on server | Conditional |

### Execution Commands in Google AI Studio Workspace

#### Option A: Direct Environment Variables (Recommended for non-interactive execution)
```bash
SUPER_ADMIN_USERNAME="mysuperadmin" \
SUPER_ADMIN_EMAIL="superadmin@example.com" \
SUPER_ADMIN_DISPLAY_NAME="Super Administrator" \
SUPER_ADMIN_PASSWORD="<strong-password-min-8-chars>" \
npm run super-admin:bootstrap
```

#### Option B: CLI Flags with Secret
```bash
HF_STUDIO_BOOTSTRAP_SECRET="<your-secret-if-set>" \
npm run super-admin:bootstrap -- \
  --username "mysuperadmin" \
  --email "superadmin@example.com" \
  --display-name "Super Administrator" \
  --password "<strong-password-min-8-chars>"
```

#### Option C: Interactive Terminal Prompts
```bash
npm run super-admin:bootstrap
```
*(Prompts for username, email, display name, and password.)*

### Server-Side Emergency Recovery Procedure (`--recovery`)
Once a Super Admin exists, normal bootstrap permanently rejects. In disaster recovery scenarios (e.g., lost Super Admin password), the server operator can reset the credentials via the audited recovery command:
```bash
HF_STUDIO_BOOTSTRAP_SECRET="<your-secret-if-set>" \
node scripts/bootstrap-super-admin.js \
  --recovery \
  --username "mysuperadmin" \
  --password "<new-strong-password>" \
  --secret "<your-secret-if-set>" \
  --reason "Emergency administrative password recovery"
```
Recovery atomically:
1. Validates the operator secret against `ENV.BOOTSTRAP_SECRET` (timing-safe).
2. Hashes the new password via `scrypt`.
3. Updates `users.password_hash` and resets `must_change_password = 0`.
4. Revokes all active sessions for the Super Admin in `user_sessions`.
5. Logs a discrete entry in `audit_logs` (`action = 'super_admin_recovery'`) with operator reason.

### How to Verify Super Admin Role After Login
1. Navigate to `/login` and sign in with the Super Admin credentials.
2. **Settings Role Badge**: Visit `/files/settings` — verify the role badge displays `super_admin`.
3. **Admin Console Navigation**: Check the `/files` workspace sidebar dropdown or direct URL `/admin` — verify the **Admin Console** link is present.
4. **Exclusive Super Admin Menus**: On `/admin`, verify **Registration Requests** (`/admin/registration-requests`) and **Messages** (`/admin/messages`) appear in the sidebar. Ordinary admins are blocked (`403`).
5. **API Verification**: `GET /api/super-admin/registration-requests` returns `200` with JSON data rather than `403 FORBIDDEN_SUPER_ADMIN_ONLY`.

---

## 4. Public Registration & Approval Workflow

### Public Page (`GET /register`, `POST /register`)
- Styled identically to `/login` (`apps/web/views/pages/register.ejs`, dark UI3 shell, `Cache-Control: no-store`).
- Fields: `Username`, `Email Address`, `Display Name`, `Password`, `Confirm Password` (plus hidden off-screen `.sr-honeypot` `website` and signed `_formToken`).
- **Pending State Only**: Submissions write to `registration_requests` with `status = 'pending'` and an immediately computed async `scrypt` hash (`hashPassword`), never creating an active `users` row directly.
- Login link added directly below Login button on `/login`: `No account? Create One` (`/register`). Pending, rejected, disabled, or non-existent accounts all receive the uniform `401 Invalid credentials.` response without enumeration hints.

### Atomic Uniqueness & Identifier Release Policy
- **Uniqueness across both active `users` and `pending` `registration_requests`**:
  - Enforced atomically inside `sqlite.transaction(...).immediate()` in `submitRegistrationRequest()` and `createManagedUser()` / `updateManagedUser()`, backed by SQLite partial unique indexes:
    - `registration_requests_pending_username_unique` (`WHERE status = 'pending'`)
    - `registration_requests_pending_email_unique` (`WHERE status = 'pending'`)
  - Concurrent registration attempts for the same handle/email serialize safely via `tx.immediate()` so exactly one succeeds and conflicting callers receive `409`.
- **Approval (`POST /admin/registration-requests/:id/approve`, `POST /api/super-admin/registration-requests/:id/approve`)**:
  - Atomically inserts into `users` with hardcoded `role = 'user'`, `status = 'active'`, `must_change_password = 0`, reusing the stored `scrypt` hash.
  - Updates request `status = 'approved'`, sets `approved_user_id`, and overwrites `password_hash = '[CONSUMED]'`. Double-approval attempts fail with `409`.
- **Rejection Retention & Identifier Release Policy (`POST /admin/registration-requests/:id/reject`, `POST /api/super-admin/registration-requests/:id/reject`)**:
  - Updates the audit record to `status = 'rejected'`, stores `reviewed_by_user_id`, `reviewed_at`, and optional sanitized `review_note`, and overwrites `password_hash = '[SCRUBBED]'`.
  - Moving `status` from `'pending'` to `'rejected'` **immediately releases** the partial unique indexes on `username` and `email`, allowing declined applicants or legitimate owners to re-apply cleanly while retaining a non-credential rejection trail.

---

## 5. Public Contact System & Super Admin Messages

- **Landing Navigation (`apps/web/views/pages/landing.ejs`)**: Added `Contact` -> `/contact` in `.lp-nav`, `.lp-mobile-nav`, and `.lp-footer-nav`.
- **Public Form (`GET /contact`, `POST /contact`)**: Dark `/login`-aligned `Send a Message` page (`apps/web/views/pages/contact.ejs`) with `Your Name`, `Your Email Address`, `Subject`, `Message`, `.sr-honeypot` `company` trap, and `_formToken`. Stored privately in `contact_messages` with no public read endpoints.
- **Super Admin Inbox (`/admin/messages`, `/admin/messages/:id`, `/api/super-admin/messages*`)**: Filterable list, unread highlighting, Mark Read / Mark Unread toggle, and Delete action. All submitted strings render strictly through EJS `<%= %>` escaping inside `<pre class="admin-message-body">`, preventing stored XSS execution.

---

## 6. Anti-Spam, Abuse & Security Protections

| Layer | Implementation | Scope |
| :--- | :--- | :--- |
| **Rate Limiting** (`apps/server/src/middleware/rateLimit.js`) | Bounded in-memory sliding window (`MAX_WINDOWS_ENTRIES = 10000`) | Login (`15/15m` IP + `18/15m` identifier), Register (`10/15m` IP + `6/15m` identifier), Contact (`8/15m` IP + `5/15m` email), Super Admin mutations (`60/1m`) |
| **Timing & Honeypot Guards** (`apps/server/src/security/formGuard.js`, `crypto.js`) | HMAC-SHA256 signed `_formToken` (`PUBLIC_FORM_MIN_SUBMIT_MS = 900ms`) + `.sr-honeypot` CSS off-screen fields + strict `assertAllowedBodyFields` allowlist | `POST /register`, `POST /contact` |
| **Duplicate Content Flood Detection** (`contactService.js`) | SHA-256 `content_hash` over normalized `(email, subject, message)` within a 15-minute window | `POST /contact` (`429 DUPLICATE_SUBMISSION`) |
| **Input & Header Safety** (`crypto.js`) | Rejects CR/LF/NUL control characters (`hasHeaderControlChars`), normalizes identifiers, bounds field lengths | Registration & contact inputs |
| **CSRF, Origin, CSP & Privacy** | Double-submit `_csrf` + `Origin`/`Referer` check; strict `script-src 'self'`; zero inline `style=`/`on*=`; `Cache-Control: no-store`; zero password/hash exposure or logging | All routes, views, APIs, and `audit_logs` |

---

## 7. Database Migration (`0004`) & Backup Integrity
- **Pre-Migration Online Backup**: `./storage/backups/hf-studio-2026-12-29T18-42-07-969Z-manual.db` (+ `.manifest.json`).
- **Migration**: `database/migrations/0004_stage19_6_superadmin_registration_contact.sql` (additive `CREATE TABLE` + `CREATE UNIQUE INDEX ... WHERE status = 'pending'` + `CREATE INDEX`, preserving all existing `users`, `documents`, `pages`, `audit_logs`, and migration history `0000`–`0003`).

---

## 8. Verification Summary
- **`tests/stage19-6-superadmin-reg-contact.test.js`**: **`7/7` PASS** (CLI bootstrap w/ existing admin + permanent lockout, `super_admin` vs `admin` vs `user` RBAC + escalation prevention, `/login` link, `/register` validation/concurrency/approval/rejection-release, `/contact` + landing nav + XSS escaping + Messages management, CSRF/Origin + rate limits, pure environment variable bootstrap, concurrency race safety, and audited server-side recovery).
- **Updated Obsolete Stage Assertions** (aligned to Stage 19.6 behavior): `tests/stage10-5-auth-admin.test.js` (`GET /register` `200` CSP check), `tests/stage11-database-persistence.test.js` (`appliedMigrationCount >= 5`), `tests/stage15-proto-export-share.test.js` (`GET /register` `200`, instant signup routes `404`), `tests/stage19-4-capture-pipeline.test.js` (`/login` includes `No account? Create One`).
- **Static & DB Audits**: `npm run lint` (**`277` JS modules**, `0` errors), **`73/73` EJS views** scanned (`0` inline `style=`, `0` inline `on*=`, `0` executable inline `<script>`), `0` `window.alert`/`confirm`/`prompt`/`open`, `npm run db:check` (`healthy: true`, `9` tables, `5` migrations), `npx drizzle-kit check` (`PASS`), `npm run db:storage-audit` (`healthy: true`).
- **Status**: **`Implementation Complete — First Super Admin Bootstrap Execution Pending`** until the initial Super Admin account is bootstrapped and verified on the live system.

---

## 9. Stage 19.6 Extension — Super Admin Management, Initial Setup, Auth UX & Manual Password Recovery

**Extension Status:** `Implementation Complete — Manual Visual Verification Pending`  
**Additive Migration:** `database/migrations/0005_stage19_6_ext_password_recovery.sql` (`appliedMigrationCount: 6`, `10` tables)

### A. Super Admin Management (`/admin/super-admins`)
- Exclusive `super_admin` sidebar menu and route (`/admin/super-admins`, `/api/super-admin/super-admins*`) strictly protected by `requireSuperAdmin`.
- Lists all Super Admin accounts (`Username`, `Email`, `Display Name`, `Status`, `Created Date`) with zero password/hash exposure.
- Supports atomic (`tx.immediate()`) **Promote to Super Admin** (from active `admin`), **Demote to Admin**, **Activate**, and **Deactivate** (revoking all active sessions immediately).
- Uses custom UI3 confirmation modal (`[data-admin-confirm-overlay]`, zero native dialogs).
- Enforces **Last-Super-Admin Protection** and **Self-Lockout Protection**, recording every action in `audit_logs` (`super_admin_promoted`, `super_admin_demoted`, `super_admin_activated`, `super_admin_deactivated`).
- Stage 19.6 ENV/CLI bootstrap principle remains unchanged; subsequent Super Admins are managed exclusively via Super Admin Management.

### B. Initial Setup (`/setup`)
- `bootstrapFirstAdmin()` now assigns `role = 'super_admin'` inside `tx.immediate()`, checking existing `admin`/`super_admin` count and pending `registration_requests` atomically.
- Public `/setup` form exposes **no** role selector, locks permanently once initialized, and never auto-promotes pre-existing ordinary `admin` accounts on legacy databases.
- Remains compatible with Stage 19.6 ENV/CLI bootstrap (`scripts/bootstrap-super-admin.js`).

### C. Button-as-Status Authentication Feedback & Contact Navigation
- Removed extra visible `.site-alert` banners from `/login`, `/register`, `/contact`, `/forgot-password`, and `/reset-password` in favor of concise inline button feedback with `aria-live="polite"` screen-reader regions and double-submission locking:
  - `/login`: `Sign In` → `Signing in...` → `Login failed` / `Success` (redirect)
  - `/register`: `Request Account` → `Creating...` → `Registration failed` / `Request submitted`
  - `/contact`: `Send Message` → `Sending...` → `Send failed` / `Message sent`
- `/contact` footer link changed to `Need access? Log in` (`/login` only; no `/register` link).
- `/login` includes `Forgot password?` (`/forgot-password`) directly below `No account? Create One`.

### D. Forgot Password & Manual Password Recovery
- `/forgot-password` (dark UI3 shell, single `Email Address` input, CSRF, `_formToken`, honeypot, IP+email rate limits) always returns a uniform generic `200` response regardless of account existence, disabled status, or pending registration. Requests are persisted **only** for active registered accounts.
- Admin Console **Password Recovery Requests** (`/admin/password-recovery-requests*`, `/api/admin/password-recovery-requests*`) is accessible to both `admin` and `super_admin` (`user` blocked with `403`). Ordinary `admin` is strictly blocked (`403 FORBIDDEN_SUPER_ADMIN_ONLY`) from generating a recovery link for any `super_admin` account.
- **Generate Recovery Link** creates a 256-bit cryptographic random token (30-minute expiry), stores **only** its SHA-256 hash (`token_hash`), displays the raw URL **once** immediately after POST with a Copy Link button, and never sends email automatically or logs raw tokens/passwords.
- `/reset-password` sets `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, displays the token-bound email read-only, rejects unexpected extra fields, consumes the token atomically (single-use), hashes the new password with `scrypt`, invalidates all other active tokens for the user, revokes all `user_sessions`, records an audit log without secrets, and preserves role/status/documents untouched.

