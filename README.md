<div align="center">

# 🚗 GigDocket

**Invite-only self-hosted gig driver shift, mileage, and expense tracker — one container, Clean Native iOS PWA.**

[![CI](https://img.shields.io/github/actions/workflow/status/selldur/GigDocket/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/selldur/GigDocket/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/selldur/GigDocket?style=flat-square&color=3584e4)](https://github.com/selldur/GigDocket/releases/latest)
[![Container](https://img.shields.io/badge/ghcr.io-amd64%20%7C%20arm64-2ea043?style=flat-square)](https://github.com/selldur/GigDocket/pkgs/container/gigdocket)
[![License](https://img.shields.io/github/license/selldur/GigDocket?style=flat-square)](./LICENSE)
![Platform](https://img.shields.io/badge/platform-Linux%20Container%20%7C%20iOS%20PWA-5e5c64?style=flat-square)

<p>
  <a href="#-screenshots">📱 Screenshots</a> ·
  <a href="#-highlights">✨ Highlights</a> ·
  <a href="#-installation">📦 Install</a> ·
  <a href="#-quick-start">🚀 Quick Start</a> ·
  <a href="./docs/self-hosting.md">🧭 Self-Hosting Guide</a> ·
  <a href="#-diagnostics--bug-reports">🩺 Diagnostics</a>
</p>

</div>

> [!TIP]
> **First time here?** Jump straight to [Quick Start](#-quick-start) to get running in under a minute. Everything stays self-hosted and local-first with zero telemetry and privacy-scrubbed diagnostics.

---

## 📱 Screenshots

<div align="center">
  <table>
    <thead>
      <tr>
        <th width="50%" align="center">Light (<code>#F2F2F7</code>)</th>
        <th width="50%" align="center">OLED Dark (<code>#000000</code>)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td width="50%" align="center">
          <img src="./docs/screenshots/today-light.png" alt="GigDocket Today view in Light mode showing weekly earnings, goal progress, and platform breakdown" width="280" /><br />
          <em>Today — Week summary &amp; goals</em>
        </td>
        <td width="50%" align="center">
          <img src="./docs/screenshots/today-dark.png" alt="GigDocket Today view in OLED Dark mode showing weekly earnings, goal progress, and platform breakdown" width="280" /><br />
          <em>Today — True OLED dark mode</em>
        </td>
      </tr>
      <tr>
        <td width="50%" align="center">
          <img src="./docs/screenshots/shifts-light.png" alt="GigDocket Shifts view showing live shift start and multi-app split shift history" width="280" /><br />
          <em>Shifts — Live Shift &amp; multi-app splits</em>
        </td>
        <td width="50%" align="center">
          <img src="./docs/screenshots/expenses-dark.png" alt="GigDocket Expenses view in OLED Dark mode showing fuel logging with full-tank MPG tracking" width="280" /><br />
          <em>Expenses — Fuel MPG &amp; receipt logging</em>
        </td>
      </tr>
    </tbody>
  </table>
</div>

<sub>Screenshots captured with synthetic demo data (`390×844` @ 2× mobile viewport).</sub>

---

## ✨ Highlights

- **Clean Native iOS PWA** — Apple Health / Wallet-inspired grouped canvas (`#F2F2F7` light / `#000000` OLED dark), Floating Pill Tab Bar, Live Shift Dynamic Pill banner, true iOS Bottom Sheets, and tabular numerals.
- **Full Driver Ledger & Offline Sync** — Live Shift timer + Missed Log (always-blank odometer on entry), optional multi-app shift pay splits, stops count, and zero-tap-default multi-vehicle tracking (hidden until a 2nd car is added), custom work-week (`Mon–Sun` / `Sun–Sat`), fuel MPG with full/partial, same-odo top-offs & per-vehicle isolation, compressed receipts, earnings goals, inline SVG trends, IRS estimate, Schedule C CSV/Tax Packet ZIP export, IndexedDB offline queue, and 5-second Undo deletes.
- **Closed Invite-Only Security** — Server-side SQLite sessions (`node:sqlite`), `scrypt` password hashing, IP + account login rate limiting, and strict `APP_ORIGIN` CSRF checks.
- **Self-Host Sovereignty & Privacy** — Zero telemetry, single SQLite file, one-tap admin `VACUUM INTO` snapshot backups with SHA-256 verification, and Zero-Leak scrubbed diagnostics via `/diag` and `--diagnostics`.

---

## 📦 Installation

### Option 1 — Pre-built Multi-Arch Container (`GHCR`: `amd64` + `arm64`)
Pull the official non-root image directly from GitHub Container Registry without cloning or building locally:
```bash
podman pull ghcr.io/selldur/gigdocket:1.0.1
# or: docker pull ghcr.io/selldur/gigdocket:1.0.1
```
See [docs/self-hosting.md](./docs/self-hosting.md) for a ready-to-use pull-only `compose.yaml`, reverse proxy configs, NAS notes, and nightly automated backups.

### Option 2 — Build from Source (`Podman` / `Docker`)
```bash
git clone https://github.com/selldur/GigDocket.git && cd GigDocket
cp .env.example .env
podman compose up -d --build
# or: docker compose up -d --build
```

### Option 3 — GitHub Releases *(Single Source of Truth)*
Download tagged releases from [GitHub Releases](https://github.com/selldur/GigDocket/releases/latest).

---

## 🚀 Quick Start

1. Copy `.env.example` to `.env`, set `APP_ORIGIN` to your public HTTPS URL, and generate a one-time `INVITE_BOOTSTRAP_TOKEN` (`openssl rand -hex 32`).
2. Start the container with `podman compose up -d --build` (or `docker compose up -d --build`) and verify `http://127.0.0.1:3000/healthz`.
3. Open your URL — GigDocket automatically shows the **Initial Admin Setup** screen when zero users exist (12+ character password). Create your admin account, clear `INVITE_BOOTSTRAP_TOKEN` in `.env`, and restart the container (`podman compose up -d`).
4. To add drivers, open **Account → Driver Invites** to generate single-use 7-day invite links. On iOS Safari, tap **Share → Add to Home Screen** over HTTPS.

### HTTPS Reverse Proxy & Local Testing
`compose.yaml` binds strictly to `127.0.0.1:3000`, and `.env.example` defaults `COOKIE_SECURE=true`. Put it behind an HTTPS proxy (e.g. **Caddy**, **Nginx**, or `tailscale serve 3000`) and set `TRUST_PROXY=true` in `.env` so rate limiting tracks real client IPs:

```caddyfile
gigdocket.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

> [!NOTE]
> For quick local HTTP testing without a proxy, set `APP_ORIGIN=http://localhost:3000` and `COOKIE_SECURE=false` in `.env`.
>
> For complete guides on **Caddy, Nginx, Tailscale Serve, Cloudflare Tunnel, Unraid/TrueNAS Scale, upgrades, and nightly `VACUUM INTO` backups**, see **[`docs/self-hosting.md`](./docs/self-hosting.md)**.

### Backup & Restore
The `gigdocket_data` volume stores **both** `gigdocket.db` (SQLite WAL mode) **and** uploaded receipt photos under `/data/receipts/`. The in-app **Tax Packet (.zip)** is for bookkeeping only:

- **One-Tap Live Database Snapshot (Admin):** Open **Account → Database Backup (Admin) → Download SQLite Backup** to download a live, integrity-checked (`PRAGMA quick_check`) SQLite snapshot (`VACUUM INTO`) with SHA-256 header. To restore: stop the container, replace `gigdocket.db`, delete stale `-wal`/`-shm` files, and restart.
- **Full Instance Backup (DB + Receipts):** Briefly stop the container so WAL transactions flush cleanly and archive the entire volume (including `/data/receipts/`):

```bash
podman compose down
podman run --rm -v gigdocket_gigdocket_data:/data -v "$PWD":/backup alpine \
  tar -czf /backup/gigdocket-backup-$(date +%F).tar.gz -C /data .
podman compose up -d
```

*(Replace `podman` with `docker` if using Docker.)*

---

## 🖥️ Platform & Compatibility

| Environment | Status | Notes |
| :--- | :--- | :--- |
| **Linux Container Host** | ✅ Supported | Non-root `USER node`, `read_only: true`, Podman or Docker behind HTTPS reverse proxy |
| **iOS Safari PWA** | ✅ Supported | Install via Share → **Add to Home Screen** over HTTPS (no Mac/Xcode required) |

---

## 🩺 Diagnostics & Bug Reports

Hit a bug? Export a **read-only, privacy-scrubbed diagnostics report** (never collects personal content, and automatically redacts hostnames, usernames, home paths, IPs/MACs, emails, hardware serials, and tokens/secrets):
- **In-App (`Ctrl+Shift+L`):** Open the **Diagnostics** bottom sheet → tap **Copy Diagnostics** or **Save JSON** (works offline with local queue/network status)
- **HTTP Endpoint:** Authenticated read-only `GET /diag`
- **CLI / Container:** `pnpm diag` (dev), `pnpm diag:prod` (`node --env-file-if-exists=.env dist/server/server/index.js --diagnostics`), or inside Docker/Podman: `podman compose exec gigdocket node --env-file-if-exists=.env dist/server/server/index.js --diagnostics`

Paste or attach the scrubbed report when opening a [GitHub Issue](https://github.com/selldur/GigDocket/issues).

---

<details>
<summary><strong>🛠️ Building from Source & Development</strong></summary>

### Prerequisites
- Node.js `>=22.15.0` (built-in `node:sqlite`)
- `pnpm` (`10.x`)

### Build & Test
```bash
git clone https://github.com/selldur/GigDocket.git
cd GigDocket
pnpm install
pnpm typecheck && pnpm test && pnpm build
```

</details>

---

## 📄 License

Licensed under **[GPLv3](./LICENSE)** — see [CHANGELOG.md](./CHANGELOG.md) for release history.

---

<div align="center">
<sub>Part of the <strong>Jeoffrey</strong> open-source suite · <a href="https://github.com/selldur">View all projects</a></sub>
</div>
