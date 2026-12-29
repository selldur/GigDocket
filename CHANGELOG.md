# Changelog

All notable changes to **GigDocket** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Layer 1 (`src/core/`):** Pure modular domain (`<= 412` LOC across 29 files) featuring forward-only SQLite `v1 → v6` migrations (`node:sqlite`), atomic corrupt-DB quarantine, shared row mappers, split per-table repositories, split invite-only `scrypt` authentication/sessions, Zod validation, fuel MPG with full/partial fill-up merging, earnings goals, platform & monthly trend insights, RFC-4180/CWE-1236 CSV & PKWARE ZIP 2.0 exports, magic-byte receipt storage with `fs.realpathSync` symlink containment, and privacy-scrubbed diagnostics + atomic `crashLog.ts`.
- **Layer 2 (`src/server/`):** Modular Hono HTTP API (`<= 353` LOC across 18 files) with split ledger routes (`queryParsers`, `shifts`, `expenses`, `summary`), strict `APP_ORIGIN` CSRF checks, CSP/`no-store` security headers, bounded sliding-window login rate limiter, `TRUST_PROXY` IP extraction, `realpathSync` static PWA serving, authenticated read-only `GET /diag`, `GET /healthz`, and CLI `--diagnostics`.
- **Layer 3 (`src/web/`):** Clean Native iOS React 19 PWA (`<= 376` LOC across 53 files) with `#F2F2F7` light / `#000000` OLED dark grouped surfaces, translucent Floating Pill Tab Bar with SF-Symbols-style filled/outlined icons, Live Shift Dynamic Pill across Today & Expenses (zero-cost mounted timer), true iOS Bottom Sheets (Edit Entry, Account with 12-char min password, Diagnostics), collapsible secondary Today rows, IndexedDB `gigdocket_offline_v1` FIFO offline sync queue, and static-shell `public/sw.js`.
- **Layer 4 (Icons, Container & Verification):** Concentric `r=38` squircle `public/icons/icon.svg` + full-bleed `180×180` `public/icons/apple-touch-icon.png`, hardened non-root `read_only: true` `Dockerfile`/`compose.yaml`/`.dockerignore`/`.env.example`, passing 6-point Re-Forge Parity Diff, and 21 Vitest suites (84 tests).
