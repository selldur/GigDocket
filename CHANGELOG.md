# Changelog

All notable changes to **HiveDocket** *(formerly GigDocket)* will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.0] - 2027-01-02

### Added
- **Interactive CSV Importer v2 (Zero Schema):**
  - Inline cell editing directly inside Step 3 (`Preview & edit`) of `CsvImportWizard` (`date`, `platform`/`category`, `gross`/`tips`/`amount`, `startOdometer`/`endOdometer`/`odometer`, `stops`/`store`/`fuelGallons`/`isFullTank`, `vehicle`, and `notes`) with debounced server-aligned live re-validation and per-field error highlighting (`aria-invalid`).
  - Non-destructive bulk default overrides for missing **Vehicle**, **Platform** (shifts), and **Category** (expenses) with `Fills N missing` counts and dashed accent indicators on default-filled cells — never overwrites existing CSV values or explicit edits.
  - Per-row include/exclude checkboxes with select-all (visible rows), status filter chips (`All` · `Ready` · `Errors` · `Duplicates` · `Excluded`), smart in-file duplicate unblocking when an earlier duplicate is excluded, two-step `Esc` blur-before-close, and full preservation of atomic single-transaction commits and per-batch undo.
  - Optional `vehicle` CSV column mapping and auto-detection matched by ID or case-insensitive vehicle name (strictly scoped to the owning user).

## [2.0.1] - 2027-01-02

### Fixed
- **Form Eyebrow Spacing:** Added `10px` breathing room between `.section-title` eyebrows and adjacent `.form-stack` forms (`START LIVE SHIFT`, `LOG EXPENSE`, `LOG MISSED SHIFT`).
- **Light-Mode Placeholder Contrast:** Set `.field input::placeholder` and `.field textarea::placeholder` to `var(--text-muted)` with `opacity: 1` (`6.52:1` Light on `#efece4`, `6.95:1` Dark on `#262a30`).
- **Double-Failure Restore Exit:** Added an explicit `rollbackFailed` flag on `RestoreError` and an injectable `onFatalRestoreFailure` server callback that logs to `last-crash.log` and exits cleanly (`process.exit(1)` after a `150ms` response flush) when both swap and automatic rollback fail.

### Changed
- **File-Only Pre-Restore Safety Snapshot:** Extracted `createDatabaseSnapshotFile()` (`VACUUM INTO ?`, `PRAGMA quick_check`, `fs.statSync().size`, zero RAM buffering) and moved pre-restore safety backups via same-directory `fs.renameSync()` + `chmod 0600`.

## [2.0.0] - 2027-01-01

### Added
- **HiveDocket Rebrand & UI Redesign (by SixCell Labs):** Full visual refresh built on the `#16181B` obsidian / `#F7F5F0` warm-paper palette, `#D98A1A` & `#F5B025` honey-gold accents (with WCAG AA `#8F5200` dark-honey text token on light surfaces), `#27A654` emerald positive states (`#1A763B` light text), hand-crafted hex-clipboard-bee app icon (`icon.svg`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`), cohesive hex iconography, honey-hex `HIVED[O]CKET` wordmark, and **`Summary` → `Hive`** tab label (`Shifts`, `Expenses`, `Analytics` unchanged).
- **Hexagonal Goal Ring (Daily & Weekly):** Shared chamfered SVG `HexGoalRing` replacing the flat progress bar for **both** Daily (`Today`) and Weekly (`Week`) goals on Mobile and Desktop — transitions smoothly to emerald at `>= 100%`, honors `prefers-reduced-motion`, and returns `null` with zero work when goals are disabled.
- **Zero-Breakage `v1.x → v2.0` Upgrade Bridges:** Automatic fallback to legacy `/data/gigdocket.db` (and `gigdocket.log`) when `DB_PATH` is unset, dual session cookie reading (`hivedocket_session` + `gigdocket_session`, both redacted in `scrubSensitiveText()`), automatic `localStorage` migration from `gigdocket_*` to `hivedocket_*`, guarded one-time IndexedDB offline queue migration (`gigdocket_offline_v1` → `hivedocket_offline_v1`), and Service Worker cache bump (`hivedocket-shell-v1`).
- **`v6 → v13` Migration Proof:** Expanded end-to-end upgrade test (`tests/core/migration-v6-to-v13.test.ts`) verifying `import_presets` (v12 constraints, `trg_import_presets_updated` trigger, cascade delete) and `import_batches` (v13 record, descending list, per-batch undo preserving legacy v6 rows).

### Fixed
- **Backup Restore Edge Cases:** Rebind the reopened `DatabaseSync` handle via `RestoreError.recoveredDb` when rollback recovers from a failed swap; update `liveAuth` alongside `liveDb` inside `onDatabaseRestored` so the hourly session prune timer never touches a closed handle; clear stale local caches, re-verify session state, and refresh app data after a successful UI restore.
- **WCAG AA Button Contrast & Token Hygiene:** Replaced hardcoded `#ffffff` on `.live-shift-end-btn` (which dropped to `2.76:1` on honey gold) with `var(--text-on-accent)` (`#16181B`, `6.44:1`), and removed remaining hardcoded hex colors outside `tokens.css`.

### Changed
- **Repository & Container Identity:** Updated package/container naming to `hivedocket` / `ghcr.io/selldur/hivedocket:2.0.0`, refreshed `README.md` (Mobile + Desktop screenshots) and `docs/self-hosting.md` (`client_max_body_size 55m` for 50 MB backup restores).

## [1.5.0] - 2027-01-01

### Added
- **Admin Backup Restore (SQLite `v13`):** Admin-only two-step restore (`POST /api/admin/backup/restore/inspect` → `confirm`) that verifies the uploaded `.db` file (SQLite magic header, `PRAGMA quick_check`, schema version `1..13`, required tables), takes a pre-restore safety backup, swaps the live database atomically with automatic rollback to the safety backup on failure, and rebinds the running data layer without a restart. Pending restores are single-use, admin-bound, and expire after 5 minutes.
- **Per-Batch Import Undo (SQLite `v13`):** Every successful CSV import commit now records an `import_batches` row (entity type, counts, mapping, and only the created row IDs) inside the same transaction as the imported rows. `GET /api/import/batches` lists recent batches and `POST /api/import/batches/:id/undo` deletes exactly the rows that batch created (cascading splits and receipts), scoped strictly to the owning user.

### Removed
- **Mobile Desktop-Only Import Notices:** Removed the "CSV import is a desktop feature" card from the mobile Shifts and Expenses tabs (the mobile PWA has no import entry point). Desktop CSV import (`>= 960px`) is unchanged.

## [1.4.1] - 2027-01-01

### Fixed
- **Import Hardening (zero schema changes):** Strip UTF-8 BOMs in the shared CSV normalization path so BOM-prefixed files detect their first header correctly; detect `,`, `;`, and tab delimiters from the header row; accept money-header currency suffixes (`Gross ($)`, `Tips ($)`, `Amount ($)`, `Total ($)`) so GigDocket's own CSV exports round-trip through the import wizard; trap focus inside the `aria-modal` import dialog with initial focus and focus restore; and enforce a server-side 10 MB import size cap with a clear `413` error (noted in the dropzone copy).

## [1.4.0] - 2026-12-31

### Added
- **Universal CSV Import on Desktop + Saved Presets (SQLite `v12`):** Added `import_presets` (`user_id`, `entity_type`, JSON `column_mapping`, updated-at trigger), a single RFC-4180 parser with column auto-detection, a shared dry-run preview (validation errors, in-file and database duplicates), and atomic batch commit via one SQLite transaction for Shifts and Expenses. Desktop wizard (`Upload → Map → Preview → Commit`) in the `>= 960px` shell with saved-preset apply/save/delete, `POST /api/import/{parse,detect,preview,commit}` and preset CRUD routes (authenticated, JSON body-limit exempt for large files), plus a static desktop-recommended notice on mobile.

## [1.3.0] - 2026-12-30

### Added
- **Custom Gig Platforms (SQLite `v11`):** Added `gig_platforms` (`user_id`, `LOWER(name)` unique index, `sort_order`, `archived_at`) with lazy transactional starter seeding (`Uber`, `DoorDash`, `Instacart`, `Spark`, `Amazon Flex`, `Lyft`), Cookie+CSRF and verified-Bearer REST routes (`/api/platforms`, `/api/platforms/reorder`, `/api/platforms/:id`), `PlatformsSection` in Account settings (add, inline rename, ↑/↓ reorder, archive/restore, remove), and ordered quick-select chip wiring across `ShiftSplitsEditor`, `LiveShiftCard`, and `MissedShiftForm`. Renaming, archiving, or deleting a platform preserves all historical `shifts` and `shift_splits` labels.
- **Maintenance Events & Odometer Reminders (SQLite `v11`):** Added `maintenance_events` (optional `vehicle_id` with `ON DELETE SET NULL`, odometer/month intervals, last service baseline, notes, `archived_at`), zero-dep reminder engine (`src/core/maintenance.ts`) computing `overdue` / `due_soon` / `ok` / `unconfigured` statuses from derived per-vehicle odometers (`shifts`, `active_shifts`, `expenses`), Cookie+Bearer routes (`/api/maintenance`, `/api/maintenance/:id/complete`), starter presets (`Oil Change`, `Tire Rotation`, `Brake Inspection`, `Air Filter`, `Wiper Blades`), `MaintenanceCard` + `MaintenanceSheet` with color-blind safe badges and 1-tap `Mark Done`, archived linked-vehicle dropdown preservation, and Desktop Sidebar attention badge.

### Changed
- **Modular App Shell:** Extracted `useUserCatalog.ts` and `useDiagnosticsAlert.ts` hooks from `src/web/App.tsx` (`496 → 466` LOC) and added `src/web/api/catalogClient.ts`, keeping every source and stylesheet file under the `500` LOC ceiling.

### Fixed
- **Strict Calendar Date Validation:** Added a UTC calendar round-trip check on maintenance `ISO_DATE_SCHEMA` (rejecting impossible dates like `2026-02-31` with `400 VALIDATION_ERROR`) and wrapped `createMaintenanceEvent` inside a SQLite transaction.

## [1.2.0] - 2026-12-30

### Added
- **Lazy-Loaded Desktop Command Center (`>= 960px`):** Added a responsive, code-split `DesktopShell` (`42.04 kB` JS / `8.00 kB` CSS chunk) inside the existing PWA so mobile (`< 960px`) loads zero desktop code. Features a persistent Left Sidebar (`Summary`, `Shifts`, `Expenses`, `Analytics`), live active-shift card with `+1 Stop`, and quick links to Account, Diagnostics, Shortcuts (`?`), and Sign out.
- **Wide Metrics Review (`src/core/desktopInsights.ts`):** Added zero-dependency `computeBestTimeSlots()` (`7 × 5` weekday × daypart `$/hr` heatmap flagging low-sample `< 2` shift slots) and `computeVehicleCostComparison()` (comparing actual vehicle expenses `/mi` against IRS Standard Mileage with adjustable rate synced via `localStorage`).
- **Sortable Data Management Tables, Inline Quick-Edit & Bulk Actions:** Added full-width `DesktopShiftsView` and `DesktopExpensesView` with sortable columns, search/filter controls, inline row quick-edit (`Enter` save / `Esc` cancel), multi-select bulk delete (with inline confirmation), and RFC-4180 formula-safe CSV export (`csvExport.ts`).
- **Side-by-Side Receipt Lightbox & Keyboard Shortcuts:** Added split-pane `ReceiptLightbox` (zoomable receipt image on left, editable expense details on right, `←`/`→` prev/next nav, `Esc` close) plus keyboard shortcuts (`1–4`, `/`, `j`/`k`/`↑`/`↓`, `Space`, `Enter`, `r`, `?`, `Ctrl/Cmd+Shift+L`).

### Changed
- **CSS Modularization:** Split `src/web/styles/forms.css` (`508 → 262` LOC) into `forms.css`, `filters.css` (`184` LOC), and `splits.css` (`65` LOC), keeping every source and stylesheet file under the `500` LOC ceiling.

## [1.1.0] - 2026-12-30

### Added
- **Companion API Opt-In Bearer Auth:** Added opt-in `authMode: 'bearer'` on `POST /api/auth/login` (`Cache-Control: no-store`, no `Set-Cookie`, returning `{ user, sessionToken, expiresAt }`) reusing SQLite `sessions.ts` (`verifySession`/`logout`) for `GigDocket-iOS` Keychain Access Group clients. Enforced strict single-auth resolution (invalid `Authorization` headers never fall back to cookies) and bypassed browser `Origin` CSRF checks strictly for verified Bearer requests while keeping cookie auth, browser CSRF, and `Content-Type: application/json` enforcement unchanged. Added `authMethod` to `GET /api/auth/status` and Bearer-aware `/api/auth/logout` & `/api/auth/logout-all`.
- **Server-Synced Live `+1 Stop` Counter (SQLite `v10`):** Added nullable `active_shifts.stops_count` (`>= 0`), generalized `PATCH /api/shifts/active` to accept `startOdometer`, absolute `stopsCount`, and atomic transactional `stopsDelta` (`+1` / `−1`, bounded `0..10,000`), and inherited active shift stops into `endActiveShift` unless explicitly overridden or cleared.
- **Live Stop Counter UI & Offline Queue Folding:** Extracted `LiveStopCounter` (`+1 Stop` + `−1` undo) in `LiveShiftCard`, added a compact `· N stops` badge to `LiveShiftPill`, and updated IndexedDB offline caching/folding/collapse (`offlineCache`, `offlineQueue`, `offlineSync`, `liveShiftQueue`) so offline stop taps survive reloads and collapse cleanly into completed shifts without orphaned updates.

## [1.0.3] - 2026-12-30

### Fixed
- **iOS Safari `Start Time` / `End Time` Overlap:** Extended the iOS-safe `.field` input constraint (`display: block; width: 100%; min-width: 0; max-width: 100%; -webkit-appearance: none; appearance: none; text-align: left;` plus left-aligned `::-webkit-date-and-time-value`) to `input[type='time']` and `input[type='datetime-local']`, fixing overlapping time fields on **Missed Log** and **Edit Shift**.

### Changed
- **Default to `Week` & `Summary` Bottom Tab Label:** Opening the app now lands on the **`Week`** summary view by default instead of `Today`, and the first Floating Pill Tab Bar label is renamed from **`Today`** to **`Summary`** to match Apple Health conventions across all five date ranges.
- **Period-Aware Empty State Copy:** Replaced the generic *"No activity yet / Log First Shift"* message with range-specific copy (*"No activity today / this week / this month / this year"* with **`Log a Shift`**, reserving *"No activity yet / Log First Shift"* for `All`).
- **45° Light / OLED Dark Split Screenshots:** Replaced the 4 single-theme PNGs in `docs/screenshots/` with 3 crisp 45° diagonal-split renders (`summary-split.png`, `shifts-split.png`, `expenses-split.png`) displayed side by side in `README.md`.

## [1.0.2] - 2026-12-29

### Fixed
- **iOS Safari Date Input Overflow:** Added `min-width: 0` on `.field` and constrained `.field input[type='date']` (`display: block; width: 100%; min-width: 0; max-width: 100%; -webkit-appearance: none; appearance: none; text-align: left;`) plus left-aligned `::-webkit-date-and-time-value` so native iOS date inputs stay flush inside cards across Expenses, Shifts, and Filters.
- **iOS Safari `Attach Receipt` Popover Anchor:** Added `position: relative` on `.field` and anchored `.sr-only-input` to `bottom: 22px; left: 72px;` so the iOS Photo Library / Take Photo / Choose File menu opens at the **Attach Receipt** button instead of the top of the screen (fixing both Log Expense and Edit Expense without reintroducing horizontal overflow).

## [1.0.1] - 2026-12-29

### Fixed
- **Full Tank Native Switch:** Replaced the wrapping `Full Tank` / `Partial` pill button in `ExpenseFormFields` with the accessible `.ios-switch` (`role="switch"`) toggle matching `TodaySecondaryTools` and `EarningsGoalSettingsCard`.
- **Narrow-Viewport (`390px`) Placeholder Trimming & Overflow Fix:** Shortened form and filter placeholders (`ExpenseFormFields`, `ShiftHistorySection`, `ExpenseHistoryList`, `LiveShiftCard`) so placeholder text no longer clips on `390px` mobile layouts, and pinned `.sr-only-input` (`top: 0; left: 0`) to eliminate a `421px` horizontal overflow on the Expenses tab that pushed the Floating Pill Tab Bar off-screen.
- **LightningCSS `backdrop-filter` Preservation:** Reordered `-webkit-backdrop-filter` before `backdrop-filter` in `nav-pill.css` so Vite 8's LightningCSS minifier preserves the unprefixed `backdrop-filter` blur in production builds.

### Changed
- **Floating Pill Tab Bar Legibility:** Added dedicated `--tab-glass-bg` (`rgba(..., 0.96)` light & dark) and bumped backdrop blur from `22px` to `28px` on `.floating-tab-bar` while keeping `--glass-bg` unchanged for `.top-bar`.
- **Light-Mode KPI Card Elevation Parity:** Elevated `.hero-metric` cards onto `var(--surface)` with `var(--radius-card)`, hairline borders, and a slightly crisper light-mode `--shadow-card` (leaving `.breakdown-item` inset on `var(--surface-2)`).
- **Refreshed Screenshots:** Regenerated all four `390×844` @ 2× Light & OLED Dark mobile screenshots in `docs/screenshots/`.

## [1.0.0] - 2026-12-29

### Added
- **Self-Hosting Guide (`docs/self-hosting.md`):** Step-by-step HTTPS reverse proxy guides (Caddy, Nginx, Tailscale Serve, Cloudflare Tunnel), Unraid & TrueNAS Scale non-root container notes, WAL + `/data/receipts/` backup/restore procedures, and a nightly automated `VACUUM INTO` backup example using built-in Node 24 `node:sqlite`.
- **Light & OLED Dark PWA Screenshot Gallery:** Added mobile-viewport (`390×844` @ 2×) Light and OLED Dark screenshots in `docs/screenshots/` showcased in `README.md` with synthetic demo data.
- **GitHub Actions CI & Multi-Arch Container Builds (`GHCR`):** Added `.github/workflows/ci.yml` (`typecheck`, `test`, `build` on PRs and `main`) and `.github/workflows/release-container.yml` (Buildx + QEMU publishing `linux/amd64` + `linux/arm64` images to `ghcr.io/selldur/gigdocket` on `v*` tags).
- **Automated `v0.1.0 → v1.0.0` SQLite Migration Proof:** Added `tests/core/migration-v6-to-v9.test.ts` proving zero-loss upgrades across all legacy `v6` tables through `v7 → v8 → v9` with `PRAGMA quick_check`, exact row/monetary/odometer parity, idempotency, and diagnostics verification.

## [0.4.0] - 2026-12-29

### Added
- **One-Tap Admin SQLite Snapshot Backup (`VACUUM INTO`):** Added authenticated admin `GET /api/admin/backup` creating a WAL-safe SQLite snapshot via `VACUUM INTO ?`, verifying `PRAGMA quick_check`, returning `X-Backup-Bytes` and `X-Backup-Sha256` headers from a single read pass, guaranteeing temp/sidecar cleanup, and surfacing a one-tap **Account → Database Backup (Admin)** download card.
- **Enriched Diagnostics & Offline `DiagnosticsSheet`:** Added `schemaVersion`, `quickCheck`, `corruptFileCount`, and a bounded 32 KiB scrubbed `recentLogFileTail` to `GET /diag` and read-only `--diagnostics` (`--env-file-if-exists=.env` in `diag:prod`). Upgraded `DiagnosticsSheet` with local device/offline state (network, sync queue count, service worker state), dead-zone offline JSON bundle copy/download, a non-destructive selectable clipboard fallback, and a one-shot launch toast if `dbStatus === 'recovered'` or `lastCrashLog` is present.
- **Optional Multi-Vehicle Support (SQLite `v9`, Zero-Tap Default):** Added `vehicles` table and nullable `vehicle_id` (`ON DELETE SET NULL`) on `shifts`, `active_shifts`, and `expenses`, user-scoped `/api/vehicles` CRUD with `assertOwnedVehicleId` ownership checks, **Account → Vehicles** management, conditional vehicle pickers/labels that stay hidden until `>= 2` active vehicles exist, and isolated per-vehicle MPG anchor chains.

## [0.3.0] - 2026-12-29

### Added
- **Schedule C Category & Vehicle vs. Non-Vehicle Subtotals:** Added per-category rows (in stable Schedule C order) and Vehicle vs. Non-Vehicle subtotals to `buildTaxSummaryCsv()`, plus a live Vehicle vs. Non-Vehicle preview inside `TaxExportCard`.
- **Optional Multi-App Shift Pay Splits:** Added SQLite `v8` child table `shift_splits` (`ON DELETE CASCADE`) and reusable `ShiftSplitsEditor` keeping single-app shifts at 1 tap / zero extra rows. Split shifts normalize totals cleanly, credit each leg proportionally in `Platform Breakdown`, support split-aware history filtering/search, and export a `Platform Splits` column in `Shifts CSV`.
- **Optional Shift Stops Count:** Added nullable SQLite `v8` `shifts.stops_count` on Live Shift end, Missed Log, and Edit Shift (with draft checkpoints and offline queue support), `· N stops` history display, and a `Stops` column in `Shifts CSV`.
- **Custom Work-Week Start Day (`Mon–Sun` vs. `Sun–Sat`):** Added SQLite `v8` `user_preferences.week_start_day` synced across devices, replaced `7D` with `Week` across `TodayTab`, `EarningsGoalBar`, and `HistoryFilterBar`, and stabilized `TodayTab` refreshes so `Earnings Goals` stays open when toggling.
- **Anchored Expense History MPG & Same-Odometer Top-Offs:** `GET /api/expenses` attaches `fuelAnchorExpenses` across page boundaries for accurate page-1 MPG, and `computeFuelEconomy()` merges same-odometer partial top-offs (`>=`) cleanly.

## [0.2.0] - 2026-12-29

### Added
- **Deferred Start Odometer on Live Shifts:** Start the shift timer immediately before walking to the car (`Start Odometer (Optional)`), see an **`Add Odo`** prompt on the `LiveShiftPill`, and add the reading inline via `PATCH /api/shifts/active` (or at shift end, including full offline queue support). SQLite migrates safely to schema `v7` (nullable `active_shifts.start_odometer`).
- **Optional Odometer on Overhead Expenses:** `phone`, `insurance`, `supplies`, `parking_tolls`, and `other` no longer force an odometer reading; `fuel` and `maintenance` still require one.
- **Cold-Offline Cache & Offline Discard:** User-scoped `localStorage` caching for `activeShift` and `Today` period views keeps dead-zone launches usable, and discarding a server-backed active shift works offline (`cancel_shift` idempotent replay).
- **Non-Blocking Offline Sync:** `runFifoSync()` skips non-401 `4xx` conflicts (recording `lastError`) while syncing remaining independent queued items (and still pausing auto-sync to prevent retry loops).
- **Above-the-Fold Onboarding:** Zero-activity `TodayTab` now elevates `EmptyRoadIllustration` + **Log First Shift** right beneath the period selector.
- **iOS Service Worker Lifecycle:** Explicit `SKIP_WAITING` update prompt toast, first-install reload guard, precached PNG icons, and automatic stale `/assets/*` pruning.

## [0.1.0] - 2026-12-28

### Added
- **Clean Native iOS PWA:** Grouped light (`#F2F2F7`) and OLED dark (`#000000`) surfaces with WCAG AA contrast tokens, translucent Floating Pill Tab Bar, Live Shift Dynamic Pill across Today & Expenses, modal Bottom Sheets (Edit Entry, Account, Diagnostics) with keyboard focus trapping, and full-bleed maskable & standard PNG app icons.
- **Complete Driver Ledger & Insights:** Live Shift timer + Missed Log (always-blank odometer on entry), expenses with on-device compressed receipt photos, fuel MPG with cross-period full/partial fill-up merging, optional daily/7-day earnings goals, platform breakdown, 12-month inline SVG trends, IRS mileage estimate, and 5-second Undo deletes.
- **Offline-First Reliability:** IndexedDB offline queue with idempotent receipt replay, draft resume banners, automatic retry pausing on errors, and full local queue purge on sign-out.
- **Invite-Only Self-Hosted Security & Container:** Single non-root, `read_only: true` Podman/Docker image backed by SQLite (`node:sqlite` WAL mode with corrupt-DB quarantine), `scrypt` password hashing (12-char min), single-use 7-day driver invites, `APP_ORIGIN` CSRF protection, and login rate limiting.
- **Bookkeeping & Zero-Leak Diagnostics:** Formula-safe CSV exports and Tax Packet ZIP archives (CSVs + attached receipts), plus read-only privacy-scrubbed diagnostics via `Ctrl+Shift+L`, `GET /diag`, and CLI `--diagnostics`.
