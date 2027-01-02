# Self-Hosting HiveDocket

HiveDocket *(formerly GigDocket, by SixCell Labs)* runs as a single hardened, non-root container backed by one SQLite database file (`node:sqlite` in WAL mode) and a `/data/receipts/` directory. This guide covers multi-arch container pulls, reverse proxies, NAS deployments, WAL-safe automated backups, in-app & cold restores, and zero-breakage `v1.x → v2.0` upgrades.

## Prerequisites & Quick Pull from GHCR

Multi-arch images are published to GitHub Container Registry for **`linux/amd64`** and **`linux/arm64`** (Raspberry Pi, ARM VPS, and Apple Silicon Linux VMs):

- **Pinned release:** `ghcr.io/selldur/hivedocket:2.0.0`
- **Floating latest:** `ghcr.io/selldur/hivedocket:latest`

### Pull Pre-Built Image (Recommended)

```bash
mkdir -p hivedocket && cd hivedocket
curl -fsSLO https://raw.githubusercontent.com/selldur/HiveDocket/main/.env.example
cp .env.example .env
```

Set `APP_ORIGIN`, keep `COOKIE_SECURE=true`, set `TRUST_PROXY=true` if behind a reverse proxy, and generate a one-time `INVITE_BOOTSTRAP_TOKEN` (`openssl rand -hex 32`).

Use this minimal `compose.yaml` (or edit the repo's `compose.yaml` to swap `build: .` for the GHCR image):

```yaml
services:
  hivedocket:
    image: ghcr.io/selldur/hivedocket:2.0.0
    restart: unless-stopped
    env_file: .env
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - hivedocket_data:/data
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp

volumes:
  hivedocket_data:
```

Start the container:

```bash
podman compose up -d
# or: docker compose up -d
```

### Build Locally from Source

If you prefer building on your own host instead of pulling from GHCR:

```bash
git clone https://github.com/selldur/HiveDocket.git && cd HiveDocket
cp .env.example .env
podman compose up -d --build
# or: docker compose up -d --build
```

---

## Reverse Proxy Configurations

Keep the container bound strictly to loopback (`127.0.0.1:3000:3000`) and terminate TLS at your reverse proxy. For **every** HTTPS proxy below, set these values in `.env`:

```dotenv
APP_ORIGIN=https://hivedocket.example.com
COOKIE_SECURE=true
TRUST_PROXY=true
```

> [!IMPORTANT]
> Set `TRUST_PROXY=true` **only** when HiveDocket is reachable solely through a single trusted reverse proxy so rate limiting and audit logs reflect real client IPs without allowing header spoofing.

### Caddy

```caddyfile
hivedocket.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy provisions TLS automatically and forwards `Host`, `X-Forwarded-For`, and `X-Forwarded-Proto`.

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name hivedocket.example.com;

    # TLS certificates (e.g. Certbot / Let's Encrypt)
    ssl_certificate     /etc/letsencrypt/live/hivedocket.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/hivedocket.example.com/privkey.pem;

    # Allow 50 MB admin backup restores (+ multipart overhead), CSV imports, and receipt uploads
    client_max_body_size 55m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Tailscale Serve

For private access on your tailnet with automatic Tailscale HTTPS certificates:

```bash
tailscale serve --bg 3000
```

Set `.env` to match your Tailscale MagicDNS hostname:

```dotenv
APP_ORIGIN=https://<machine>.<tailnet>.ts.net
COOKIE_SECURE=true
TRUST_PROXY=true
```

### Cloudflare Tunnel (`cloudflared`)

Point a tunnel ingress rule at the local loopback port (in `~/.cloudflared/config.yml` or the Zero Trust dashboard):

```yaml
ingress:
  - hostname: hivedocket.example.com
    service: http://127.0.0.1:3000
  - service: http_status:404
```

Set `.env`:

```dotenv
APP_ORIGIN=https://hivedocket.example.com
COOKIE_SECURE=true
TRUST_PROXY=true
```

---

## NAS Deployments (Unraid & TrueNAS Scale)

HiveDocket ships with a hardened runtime profile:

| Setting | Value | Purpose |
| :--- | :--- | :--- |
| User / Group | `USER node` (UID `1000` / GID `1000`) | Runs non-root inside the container |
| Root Filesystem | `read_only: true` | Only `/data` and `/tmp` are writable |
| Capabilities | `cap_drop: [ALL]` | Drops all Linux capabilities |
| Security Opt | `no-new-privileges:true` | Prevents privilege escalation |
| Temp Mount | `tmpfs: [/tmp]` | Ephemeral scratch space in memory |
| Persistent Data | `/data` | Stores `hivedocket.db` (or legacy `gigdocket.db`), WAL files, and `/data/receipts/` |

When using a **host bind mount** (common on Unraid `/mnt/user/appdata/hivedocket` or TrueNAS Scale datasets) instead of a named Docker/Podman volume, pre-create the directory and assign ownership to UID/GID `1000:1000`:

```bash
mkdir -p /path/to/hivedocket-data
chown -R 1000:1000 /path/to/hivedocket-data
```

In your NAS container template, map that host path to `/data`, keep `read_only` enabled with a `/tmp` tmpfs mount, publish port `3000` only to your reverse proxy network or `127.0.0.1`, and pass the environment variables from `.env.example`.

---

## Backup & Restore (WAL-Safe DB + `/data/receipts/`)

HiveDocket stores **both** the SQLite WAL database (`hivedocket.db`) and uploaded receipt images (`/data/receipts/`) inside `/data`. Never copy a live `.db` file directly with `cp` while the container is running — use one of the WAL-safe methods below.

### Option 1 — One-Tap Admin UI Snapshot & In-App Verified Restore

1. **Backup:** Sign in as an admin and open **Account → Database Backup (Admin) → Download SQLite Backup** (`GET /api/admin/backup`). The server creates a consistent snapshot via `VACUUM INTO`, verifies it with `PRAGMA quick_check`, and returns its SHA-256 digest in `X-Backup-Sha256`.
2. **In-App Restore (50 MB max):** Click **Restore from Backup…** to upload a `.db` snapshot. HiveDocket inspects the SQLite magic header, `PRAGMA quick_check`, schema version (`1..13`), and required tables first, then presents a summary for explicit confirmation. Confirming saves a pre-restore safety backup (`*.pre-restore-*.db`), atomically swaps the file, rebinds the live database and auth services (with automatic rollback on failure), and refreshes your session and view.

> [!NOTE]
> The in-app snapshot and restore cover the SQLite database only. Use Option 2 or Option 3 to back up `/data/receipts/` alongside the database. If you use Nginx in front of HiveDocket, ensure `client_max_body_size 55m;` so 50 MB backup uploads are not rejected with `413`.

### Option 2 — Nightly Automated `VACUUM INTO` Backup

Because HiveDocket uses Node 24's built-in `node:sqlite`, you do **not** need `sqlite3` installed inside the container. Run a live, integrity-checked snapshot to `/tmp/hivedocket-backup.db` (writable under `read_only: true`), copy it out, clean up temporary sidecars, archive `/data/receipts/`, and prune backups older than 14 days:

```bash
#!/usr/bin/env bash
set -euo pipefail

ENGINE="${ENGINE:-podman}"
COMPOSE_DIR="${COMPOSE_DIR:-/opt/hivedocket}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/hivedocket}"
SERVICE="${SERVICE:-hivedocket}"
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
TMP_SNAP="/tmp/hivedocket-backup.db"

mkdir -p "$BACKUP_DIR"

cleanup() {
  "$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" exec -T "$SERVICE" \
    rm -f "$TMP_SNAP" "${TMP_SNAP}-wal" "${TMP_SNAP}-shm" >/dev/null 2>&1 || true
}
trap cleanup EXIT

"$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" exec -T "$SERVICE" \
  node --input-type=module -e '
    import fs from "node:fs";
    import { DatabaseSync } from "node:sqlite";
    const envPath = process.env.DB_PATH;
    const src = envPath || (fs.existsSync("/data/hivedocket.db") ? "/data/hivedocket.db" : "/data/gigdocket.db");
    const dst = "/tmp/hivedocket-backup.db";
    for (const f of [dst, `${dst}-wal`, `${dst}-shm`]) {
      try { fs.unlinkSync(f); } catch (e) { if (e?.code !== "ENOENT") throw e; }
    }
    const db = new DatabaseSync(src, { readOnly: true });
    try {
      db.prepare("VACUUM INTO ?").run(dst);
    } finally {
      db.close();
    }
    const check = new DatabaseSync(dst, { readOnly: true });
    try {
      const row = check.prepare("PRAGMA quick_check;").get();
      const status = row ? Object.values(row)[0] : undefined;
      if (status !== "ok") throw new Error(`quick_check failed: ${String(status)}`);
    } finally {
      check.close();
    }
  '

CID="$("$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" ps -q "$SERVICE")"
"$ENGINE" cp "$CID:$TMP_SNAP" "$BACKUP_DIR/hivedocket-$STAMP.db"

"$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" exec -T "$SERVICE" \
  sh -c 'if [ -d /data/receipts ]; then tar -C /data -czf - receipts; fi' \
  > "$BACKUP_DIR/hivedocket-receipts-$STAMP.tar.gz"
if [ ! -s "$BACKUP_DIR/hivedocket-receipts-$STAMP.tar.gz" ]; then
  rm -f "$BACKUP_DIR/hivedocket-receipts-$STAMP.tar.gz"
fi

find "$BACKUP_DIR" -type f \( -name 'hivedocket-*.db' -o -name 'hivedocket-receipts-*.tar.gz' \) -mtime +14 -delete
```

### Option 3 — Full Cold Volume Tar Backup

Briefly stop the container so SQLite flushes all WAL pages cleanly, then archive the entire volume:

```bash
podman compose down
podman run --rm -v hivedocket_hivedocket_data:/data:ro -v "$PWD":/backup alpine \
  tar -czf "/backup/hivedocket-full-$(date +%F).tar.gz" -C /data .
podman compose up -d
```

*(Replace `podman` with `docker` if using Docker.)*

### Manual Cold Restore Procedure

1. **Stop HiveDocket:** `podman compose down`
2. **Replace database and `/data/receipts/`** from your backup archive (keep your filename matching `DB_PATH` — `/data/hivedocket.db`, or `/data/gigdocket.db` on legacy volumes).
3. **Delete stale WAL/SHM sidecars:**
   ```bash
   rm -f /path/to/hivedocket-data/*.db-wal /path/to/hivedocket-data/*.db-shm
   ```
4. **Fix ownership** for host bind mounts: `chown -R 1000:1000 /path/to/hivedocket-data`
5. **Start and verify:** `podman compose up -d` and run `--diagnostics` below.

---

## Upgrading from `GigDocket v1.x` → `HiveDocket v2.0.0`

Upgrading is **zero-breakage** — you do **not** need to rename your database, re-upload receipts, or force drivers to sign in again:

- **Database & Logs:** If `DB_PATH` is unset in `.env` and `/data/hivedocket.db` does not exist yet while `/data/gigdocket.db` exists on your mounted volume, HiveDocket automatically opens `/data/gigdocket.db` (and writes to `gigdocket.log`) in place.
- **Sessions:** Both `hivedocket_session` and legacy `gigdocket_session` cookies are accepted; the next sign-in transitions cleanly to `hivedocket_session`.
- **Browser Storage & Offline Queue:** Saved drafts, IRS preferences, and cached views migrate automatically from `gigdocket_*` to `hivedocket_*`. Pending IndexedDB offline queue items are copied once from `gigdocket_offline_v1` to `hivedocket_offline_v1` before removing the old database.
- **Service Worker:** `hivedocket-shell-v1` automatically evicts the old `gigdocket-shell-v2` cache on activation.
- **Existing Volume Mount:** Keep mounting your existing volume (`gigdocket_data:/data` or your host bind mount) when switching the image to `ghcr.io/selldur/hivedocket:2.0.0`.
- **Nginx Reverse Proxy:** Raise `client_max_body_size` from `15m` to **`55m`** to support 50 MB in-app backup restores.

## Upgrading & Diagnostics Verification

HiveDocket runs forward-only SQLite schema migrations automatically at startup inside `BEGIN IMMEDIATE` transactions.

1. *(Recommended)* Take a backup first (Option 1, 2, or 3 above).
2. Update your image tag to `ghcr.io/selldur/hivedocket:2.0.0` (or `latest`), pull, and restart:
   ```bash
   podman compose pull && podman compose up -d
   ```
3. Run the read-only, privacy-scrubbed diagnostics CLI to confirm the upgrade:
   ```bash
   podman compose exec hivedocket node --env-file-if-exists=.env dist/server/server/index.js --diagnostics
   ```
   Confirm the JSON output reports:
   - `version`: `"2.0.0"`
   - `schemaVersion`: `13`
   - `quickCheck`: `"ok"`
   - `corruptFileCount`: `0`
