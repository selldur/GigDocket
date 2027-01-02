<div align="center">

# 🐝 HiveDocket

**Gig, mileage & income tracker — *by SixCell Labs*. Invite-only, self-hosted, single container, Clean Native PWA & Desktop Command Center.**

[![CI](https://img.shields.io/github/actions/workflow/status/selldur/HiveDocket/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/selldur/HiveDocket/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/selldur/HiveDocket?style=flat-square&color=d98a1a)](https://github.com/selldur/HiveDocket/releases/latest)
[![Container](https://img.shields.io/badge/ghcr.io-amd64%20%7C%20arm64-27a654?style=flat-square)](https://github.com/selldur/HiveDocket/pkgs/container/hivedocket)
[![License](https://img.shields.io/github/license/selldur/HiveDocket?style=flat-square)](./LICENSE)
![Platform](https://img.shields.io/badge/platform-Linux%20Container%20%7C%20iOS%20PWA%20%7C%20Desktop-16181b?style=flat-square)

<p>
  <a href="#-screenshots">📱 Screenshots</a> ·
  <a href="#-highlights">✨ Highlights</a> ·
  <a href="#-installation">📦 Install</a> ·
  <a href="#-upgrading-from-gigdocket-v1x">🔄 v1.x Upgrade</a> ·
  <a href="./docs/self-hosting.md">🧭 Self-Hosting Guide</a> ·
  <a href="#-diagnostics--bug-reports">🩺 Diagnostics</a>
</p>

</div>

> [!TIP]
> **Upgrading from GigDocket v1.x?** `v2.0.0` is **zero-breakage** — existing volumes (`/data/gigdocket.db`), session cookies, `localStorage` drafts/preferences, and queued IndexedDB offline items continue seamlessly. See [Upgrading from GigDocket v1.x](#-upgrading-from-gigdocket-v1x).

---

## 📱 Screenshots

<div align="center">
  <table>
    <thead>
      <tr>
        <th width="33%" align="center">Hive</th>
        <th width="33%" align="center">Shifts</th>
        <th width="33%" align="center">Expenses</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td width="33%" align="center">
          <img src="./docs/screenshots/hive-split.png" alt="HiveDocket Hive view split 45 degrees between warm Light mode and Obsidian Dark mode showing the Hexagonal Goal Ring, weekly earnings, and platform breakdown" width="240" /><br />
          <em>Hex Goal Ring (Daily &amp; Weekly)</em>
        </td>
        <td width="33%" align="center">
          <img src="./docs/screenshots/shifts-split.png" alt="HiveDocket Shifts view split 45 degrees between Light mode and Obsidian Dark mode showing live shift start and multi-app split history" width="240" /><br />
          <em>Live Shift &amp; splits</em>
        </td>
        <td width="33%" align="center">
          <img src="./docs/screenshots/expenses-split.png" alt="HiveDocket Expenses view split 45 degrees between Light mode and Obsidian Dark mode showing fuel logging and receipt tracking" width="240" /><br />
          <em>Fuel MPG &amp; receipts</em>
        </td>
      </tr>
    </tbody>
  </table>
  <br />
  <img src="./docs/screenshots/desktop-hive-split.png" alt="HiveDocket Desktop Command Center split 45 degrees between Light mode and Obsidian Dark mode showing the sidebar navigation, Hexagonal Goal Ring, and wide metrics dashboard" width="820" /><br />
  <sub><strong>Desktop Command Center</strong> (<code>1440×900</code>, lazy-loaded at <code>&gt;= 960px</code>) &amp; Mobile PWA (<code>390×844</code> @ 2×) · 45° Warm Light (<code>#F7F5F0</code>) / Obsidian Dark (<code>#16181B</code>) split · synthetic demo data.</sub>
</div>

---

## ✨ Highlights

- **HiveDocket Visual Craft *(by SixCell Labs)*** — Obsidian (`#16181B`), warm paper (`#F7F5F0`), honey gold (`#D98A1A` / `#F5B025`, WCAG AA `#8F5200` light text token), and emerald (`#27A654`) palette with cohesive hex iconography, flagship hex-clipboard-bee app icon, and a shared chamfered **Hexagonal Goal Ring** for **both Daily and Weekly goals**.
- **Mobile PWA & Desktop Command Center** — Fast mobile pill navigation (**Hive · Shifts · Expenses**) plus a lazy-loaded `>= 960px` desktop shell (**Hive · Shifts · Expenses · Analytics**) with sortable/filterable tables, inline quick-edit, bulk CSV export, receipt lightbox, keyboard shortcuts (`1–4`, `/`, `j`/`k`, `?`), and universal CSV import with saved presets and one-click per-batch undo.
- **Full Driver Ledger & Offline Sync** — Live Shift timer with server-synced **`+1 Stop`** counter, multi-app shift pay splits, custom gig platforms, maintenance events with odometer/month reminders, multi-vehicle MPG chains, compressed receipts, Schedule C CSV / Tax Packet ZIP export, IndexedDB offline queue, and 5-second Undo deletes.
- **Closed Invite-Only Security & Self-Host Sovereignty** — Single non-root container (`node:sqlite` WAL mode), `scrypt` password hashing, rate limiting, strict `APP_ORIGIN` CSRF checks, opt-in `Authorization: Bearer` Companion API auth, one-tap admin backup + verified two-step in-app restore (50 MB max with pre-restore safety snapshot & automatic rollback), zero telemetry, and privacy-scrubbed diagnostics (`/diag` & `--diagnostics`).

---

## 📦 Installation

### Option 1 — Pre-built Multi-Arch Container (`GHCR`: `amd64` + `arm64`)
```bash
podman pull ghcr.io/selldur/hivedocket:2.0.0
# or: docker pull ghcr.io/selldur/hivedocket:2.0.0
```
See [docs/self-hosting.md](./docs/self-hosting.md) for a ready-to-use pull-only `compose.yaml`, reverse proxy configs (`client_max_body_size 55m` for Nginx), NAS notes, and nightly automated backups.

### Option 2 — Build from Source (`Podman` / `Docker`)
```bash
git clone https://github.com/selldur/HiveDocket.git && cd HiveDocket
cp .env.example .env
podman compose up -d --build
# or: docker compose up -d --build
```

### Option 3 — GitHub Releases *(Single Source of Truth)*
Download tagged releases from [GitHub Releases](https://github.com/selldur/HiveDocket/releases/latest).

---

## 🔄 Upgrading from GigDocket `v1.x`

1. Back up your `/data` volume (recommended) and update your image tag to `ghcr.io/selldur/hivedocket:2.0.0` while keeping your existing volume mount.
2. **Database & Logs:** When `DB_PATH` is unset and `/data/hivedocket.db` does not exist yet, an existing `/data/gigdocket.db` (and `gigdocket.log`) is opened automatically in place.
3. **Cookies, Storage & Offline Queue:** Legacy `gigdocket_session` cookies keep working (rotating cleanly on next sign-in and revoking cleanly on logout); `localStorage` settings/drafts migrate from `gigdocket_*` to `hivedocket_*`; pending offline items migrate once from `gigdocket_offline_v1` to `hivedocket_offline_v1`; `hivedocket-shell-v1` automatically evicts `gigdocket-shell-v2`.
4. **Nginx Users:** Raise `client_max_body_size` from `15m` to **`55m`** for verified 50 MB backup restores.

---

## 🚀 Quick Start

1. Copy `.env.example` to `.env`, set `APP_ORIGIN` to your public HTTPS URL, and generate a one-time `INVITE_BOOTSTRAP_TOKEN` (`openssl rand -hex 32`).
2. Start the container with `podman compose up -d --build` (or `docker compose up -d --build`) and verify `http://127.0.0.1:3000/healthz`.
3. Open your URL — HiveDocket automatically shows the **Initial Admin Setup** screen when zero users exist (12+ character password). Create your admin account, clear `INVITE_BOOTSTRAP_TOKEN` in `.env`, and restart.
4. To add drivers, open **Account → Driver Invites** to generate single-use 7-day invite links. On iOS Safari, tap **Share → Add to Home Screen** over HTTPS.

> [!NOTE]
> For complete guides on **Caddy, Nginx (`client_max_body_size 55m`), Tailscale Serve, Cloudflare Tunnel, Unraid/TrueNAS Scale, backup/restore, and nightly `VACUUM INTO` backups**, see **[`docs/self-hosting.md`](./docs/self-hosting.md)**.

---

## 🖥️ Platform & Compatibility

| Environment | Status | Notes |
| :--- | :--- | :--- |
| **Linux Container Host** | ✅ Supported | Non-root `USER node`, `read_only: true`, Podman or Docker behind HTTPS reverse proxy |
| **iOS Safari PWA** | ✅ Supported | Install via Share → **Add to Home Screen** over HTTPS |
| **Desktop Web (`>= 960px`)** | ✅ Supported | Lazy-loaded Command Center with keyboard shortcuts and CSV import/undo |

---

## 🩺 Diagnostics & Bug Reports

Export a **read-only, privacy-scrubbed diagnostics report** (never collects personal content; automatically redacts hostnames, usernames, home paths, IPs/MACs, emails, serials, session cookies, and secrets):
- **In-App (`Ctrl+Shift+L`):** Open **Diagnostics** → **Copy Diagnostics** or **Save JSON** (works offline)
- **HTTP Endpoint:** Authenticated read-only `GET /diag`
- **CLI / Container:** `pnpm diag` (dev), `pnpm diag:prod`, or `podman compose exec hivedocket node --env-file-if-exists=.env dist/server/server/index.js --diagnostics`

Attach the scrubbed report when opening a [GitHub Issue](https://github.com/selldur/HiveDocket/issues).

---

<details>
<summary><strong>🛠️ Building from Source & Development</strong></summary>

### Prerequisites
- Node.js `>=22.15.0` (built-in `node:sqlite`)
- `pnpm` (`10.x`)

### Build & Test
```bash
git clone https://github.com/selldur/HiveDocket.git
cd HiveDocket
pnpm install
pnpm typecheck && pnpm test && pnpm build
```

</details>

---

## 📄 License

Licensed under **[GPLv3](./LICENSE)** — see [CHANGELOG.md](./CHANGELOG.md) for release history.

---

<div align="center">
<sub>A <strong>SixCell Labs</strong> product · Part of the <strong>Jeoffrey</strong> open-source suite · <a href="https://github.com/selldur">View all projects</a></sub>
</div>
