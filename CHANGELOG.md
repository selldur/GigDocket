# Changelog

All notable changes to **GigDocket** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-28

### Added
- **Clean Native iOS PWA:** Grouped light (`#F2F2F7`) and OLED dark (`#000000`) surfaces with WCAG AA contrast tokens, translucent Floating Pill Tab Bar, Live Shift Dynamic Pill across Today & Expenses, modal Bottom Sheets (Edit Entry, Account, Diagnostics) with keyboard focus trapping, and full-bleed maskable & standard PNG app icons.
- **Complete Driver Ledger & Insights:** Live Shift timer + Missed Log (always-blank odometer on entry), expenses with on-device compressed receipt photos, fuel MPG with cross-period full/partial fill-up merging, optional daily/7-day earnings goals, platform breakdown, 12-month inline SVG trends, IRS mileage estimate, and 5-second Undo deletes.
- **Offline-First Reliability:** IndexedDB offline queue with idempotent receipt replay, draft resume banners, automatic retry pausing on errors, and full local queue purge on sign-out.
- **Invite-Only Self-Hosted Security & Container:** Single non-root, `read_only: true` Podman/Docker image backed by SQLite (`node:sqlite` WAL mode with corrupt-DB quarantine), `scrypt` password hashing (12-char min), single-use 7-day driver invites, `APP_ORIGIN` CSRF protection, and login rate limiting.
- **Bookkeeping & Zero-Leak Diagnostics:** Formula-safe CSV exports and Tax Packet ZIP archives (CSVs + attached receipts), plus read-only privacy-scrubbed diagnostics via `Ctrl+Shift+L`, `GET /diag`, and CLI `--diagnostics`.
