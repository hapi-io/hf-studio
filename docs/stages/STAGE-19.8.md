# STAGE 19.8 — Password Recovery Security Fix, Admin Detail Layout Refinement & Interaction Feedback

- **Status:** `Implementation Complete — Manual Visual Verification Pending`
- **Date:** `2026-12-29`
- **Scope:** Password recovery security flow, Origin/CSRF validation, recovery link expiration (24h), Admin Registration & Password Recovery detail layouts, and interaction feedback animation
- **Dependencies:** Stage 19.6, Stage 19.7
- **DB Migrations / New npm Dependencies:** None (`0` migrations, `0` new dependencies)

---

## 1. Executive Summary

Stage 19.8 resolves a critical 403 Forbidden defect preventing Admin and Super Admin users from generating manual password recovery links, updates the recovery link TTL from 30 minutes to exactly 24 hours across server and client layers, unifies and aligns desktop card layouts on the Registration Request Detail and Password Recovery Request Detail views, and implements an accessible error rejection shake animation across all button-as-status controls.

---

## 2. Root Cause Analysis & Security Fix (Section 1)

### The Defect
When an authorized Administrator or Super Administrator attempted to generate a manual password recovery link on `/admin/password-recovery-requests/:requestId` via POST to `/admin/password-recovery-requests/:requestId/generate-link`, the server immediately returned:
`403 Access denied — Cross-origin request verification failed. Please return and try again.`

### Root Cause
1. **Canonical Origin Mismatch Behind Reverse Proxies**: In containerized and cloud preview environments (such as Google Cloud Run preview on `ais-dev-...run.app`), the browser sends `Origin: https://ais-dev-...run.app`. However, the container receives internal `Host: localhost:8080` (or `localhost:3000`). If the proxy does not forward `X-Forwarded-Host`, `verifySameOriginHeaders` compared the browser origin against `req.get('x-forwarded-host') || req.get('host')`, rejecting the legitimate user request as a cross-origin attack. Canonical `APP_URL` was not considered in allowed hosts.
2. **Referrer-Policy Header Stripping**: `renderAdminPasswordRecoveryDetail` set `Referrer-Policy: no-referrer` on the GET view. When the administrator submitted the form, browsers stripped referrer headers and/or sent `Origin: null`. `new URL('null')` threw an uncaught error, causing `verifySameOriginHeaders` to reject the request with 403.
3. **Public URL Generation**: `resolvePublicBaseUrl(req)` did not prioritize `process.env.APP_URL`, causing generated URLs to fall back to internal proxy hosts rather than canonical application domains.

### Remediation Implemented
- In `apps/server/src/middleware/auth.js`: Implemented `getCanonicalExpectedHosts(req)` which constructs a strict Set of permitted hosts containing:
  - `req.get('host')` (normalized, with/without default ports)
  - `req.get('x-forwarded-host')` / `req.headers['x-forwarded-host']`
  - Canonical host from `process.env.APP_URL` / `process.env.HF_STUDIO_APP_URL`
- In `verifySameOriginHeaders(req)`:
  - Origin host is validated against the permitted host set.
  - If `Origin: 'null'` is sent due to privacy-stripping or sandboxing, the check falls back to validating `Referer` against the permitted host set; if neither is valid, the request is rejected.
  - If neither Origin nor Referer is provided (e.g. standard same-origin or programmatic callers), the request proceeds to strict CSRF token validation.
- In `apps/server/src/controllers/passwordRecoveryController.js`:
  - `resolvePublicBaseUrl(req)` prioritizes canonical `process.env.APP_URL` when configured.
  - `renderAdminPasswordRecoveryDetail` sets `Referrer-Policy: strict-origin-when-cross-origin` on GET requests while preserving `Referrer-Policy: no-referrer` on the sensitive link-generation POST response.
- Preserved 100% of security controls: zero wildcard origins, zero weakened CSRF, zero weakened CSP, zero relaxed RBAC.

---

## 3. Recovery Link Expiration — 24 Hours (Section 2)

- Changed `PASSWORD_RECOVERY_TTL_MS` in `apps/server/src/services/passwordRecoveryService.js` from `30 * 60 * 1000` (30 minutes) to `24 * 60 * 60 * 1000` (86,400,000 ms = 1,440 minutes).
- Updated user-facing copy on `/admin/password-recovery-requests/:id` to `Generates a single-use token valid for 24 hours.`
- Expiration rules strictly verified:
  - Requests verified before 24 hours: Valid (`valid: true`).
  - Requests verified at or after 24 hours: Expired (`valid: false, reason: 'expired'`).
  - Single-use strictly enforced: Upon consumption in `completePasswordRecovery`, the stored SHA-256 hash is scrubbed (`token_hash = NULL`), rendering subsequent uses invalid (`valid: false, reason: 'invalid'`).
  - Generating a new recovery link supersedes and revokes any prior active recovery token for the same user.
  - Only SHA-256 hashes are stored in SQLite; raw tokens are never recorded in database, logs, or audit logs.

---

## 4. Admin Detail Pages Layout Alignment (Sections 3 & 4)

### Problem
On `/admin/registration-requests/:id` and `/admin/password-recovery-requests/:id`, the left "Request Details" panel used an open `.adm-section` container with an external heading starting at `y = 0` and a bordered `<dl class="adm-dl">` starting below it, while the right action panel used `.adm-surface` starting with a card border at `y = 0`. This caused an unaligned, uneven card top border and inconsistent padding.

### Solution
- Standardized both pages to use the unified `.adm-surface` card pattern for both columns:
  - Left column: `<section class="adm-surface" aria-labelledby="*-summary-heading">` with `<div class="adm-surface-head"><h2 class="adm-surface-title">Request Details</h2></div>`.
  - Inside `.adm-surface`, definition lists use `.adm-dl adm-dl--surface` which removes double borders and outer backgrounds, rendering clean hairline dividers between rows.
  - Right column: `<section class="adm-surface">` with matching `.adm-surface-head`, `.adm-surface-title`, and identical 20px padding.
  - Both left and right panel top edges align at `y = 0` on desktop (`.adm-detail-grid`).
  - On `/admin/password-recovery-requests/:id`, the one-time secret reveal panel is located inside the "Manual Recovery Link" surface panel with `word-break: break-all`, `(24 hours)` expiration display, and copy trigger.
  - On viewports `<= 1180px`, grid smoothly collapses to single-column vertical stack with no horizontal overflow.

---

## 5. Button Feedback — Error Rejection Animation (Section 5)

- Added `@keyframes hf-btn-shake` horizontal shake keyframes:
  - Timing: 320ms with `cubic-bezier(0.36, 0.07, 0.19, 0.97)`.
  - Plays exactly once (`iteration-count: 1`), zero infinite loop.
  - Preserves dimensions, height (44px/32px), width, and layout flow position using `transform: translateX()`.
- Applied to:
  - `.login-submit[data-state='error']` in `site.css` (Login, Register, Setup, Contact, Forgot Password, Reset Password).
  - `.site-btn[data-state='error']` in `admin.css` (Admin actions, manual recovery link generation).
- Added `prefers-reduced-motion: reduce` media query in both stylesheets to disable animation for accessibility while preserving the static red error state.
- Added `initAdminButtonFeedback()` in `admin.js` to auto-restore error buttons to idle state after 2800ms.

---

## 6. Verification Results

| Check / Suite | Result | Details |
| :--- | :--- | :--- |
| `node scripts/check-syntax.js` | **PASS** | 282 modules clean |
| `tests/stage19-6-ext.test.js` | **PASS (4/4)** | Super admin RBAC, button-as-status, recovery link security |
| `tests/stage19-7-admin-redesign.test.js` | **PASS (4/4)** | 11 admin routes, custom dropdowns, CSP clean, user-scoped routing |
| `tests/stage19-8-security-layout-feedback.test.js` | **PASS (3/3)** | 403 fix, canonical Origin, 24h expiration, single use, layout alignment, button shake |
| Full Test Suite (`npm test`) | **377/378 PASS** | All functional tests passing (1 pre-existing engine version check noted in project context) |

---

## 7. Status Declaration

`Implementation Complete — Manual Visual Verification Pending`
*(Automated tests and static contract checks pass; manual browser verification remains pending for physical display inspection).*
