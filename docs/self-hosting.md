# Self-Hosting GigDocket

GigDocket runs as a single hardened, non-root container backed by one SQLite database file (`node:sqlite` in WAL mode) and a `/data/receipts/` directory. This guide covers multi-arch container pulls, reverse proxies, NAS deployments, WAL-safe automated backups, restores, and upgrades.

## Prerequisites & Quick Pull from GHCR

Multi-arch images are published to GitHub Container Registry for **`linux/amd64`** and **`linux/arm64`** (Raspberry Pi, ARM VPS, and Apple Silicon Linux VMs):

- **Pinned release:** `ghcr.io/selldur/gigdocket:1.2.0`
- **Floating latest:** `ghcr.io/selldur/gigdocket:latest`

### Pull Pre-Built Image (Recommended)

```bash
mkdir -p gigdocket && cd gigdocket
curl -fsSLO https://raw.githubusercontent.com/selldur/GigDocket/main/.env.example
cp .env.example .env
```

Set `APP_ORIGIN`, keep `COOKIE_SECURE=true`, set `TRUST_PROXY=true` if behind a reverse proxy, and generate a one-time `INVITE_BOOTSTRAP_TOKEN` (`openssl rand -hex 32`).

Use this minimal `compose.yaml` (or edit the repo's `compose.yaml` to swap `build: .` for the GHCR image):

```yaml
services:
  gigdocket:
    image: ghcr.io/selldur/gigdocket:1.2.0
    restart: unless-stopped
    env_file: .env
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - gigdocket_data:/data
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp

volumes:
  gigdocket_data:
```

Start the container:

```bash
podman compose up -d
# or: docker compose up -d
```

### Build Locally from Source

If you prefer building on your own host instead of pulling from GHCR:

```bash
git clone https://github.com/selldur/GigDocket.git && cd GigDocket
cp .env.example .env
podman compose up -d --build
# or: docker compose up -d --build
```

---

## Reverse Proxy Configurations

Keep the container bound strictly to loopback (`127.0.0.1:3000:3000`) and terminate TLS at your reverse proxy. For **every** HTTPS proxy below, set these values in `.env`:

```dotenv
APP_ORIGIN=https://gigdocket.example.com
COOKIE_SECURE=true
TRUST_PROXY=true
```

> [!IMPORTANT]
> Set `TRUST_PROXY=true` **only** when GigDocket is reachable solely through a single trusted reverse proxy so rate limiting and audit logs reflect real client IPs without allowing header spoofing.

### Caddy

```caddyfile
gigdocket.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy provisions TLS automatically and forwards `Host`, `X-Forwarded-For`, and `X-Forwarded-Proto`.

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name gigdocket.example.com;

    # TLS certificates (e.g. Certbot / Let's Encrypt)
    ssl_certificate     /etc/letsencrypt/live/gigdocket.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/gigdocket.example.com/privkey.pem;

    # Allow compressed receipt photo uploads without hitting Nginx's 1m default
    client_max_body_size 15m;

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
  - hostname: gigdocket.example.com
    service: http://127.0.0.1:3000
  - service: http_status:404
```

Set `.env`:

```dotenv
APP_ORIGIN=https://gigdocket.example.com
COOKIE_SECURE=true
TRUST_PROXY=true
```

---

## NAS Deployments (Unraid & TrueNAS Scale)

GigDocket ships with a hardened runtime profile:

| Setting | Value | Purpose |
| :--- | :--- | :--- |
| User / Group | `USER node` (UID `1000` / GID `1000`) | Runs non-root inside the container |
| Root Filesystem | `read_only: true` | Only `/data` and `/tmp` are writable |
| Capabilities | `cap_drop: [ALL]` | Drops all Linux capabilities |
| Security Opt | `no-new-privileges:true` | Prevents privilege escalation |
| Temp Mount | `tmpfs: [/tmp]` | Ephemeral scratch space in memory |
| Persistent Data | `/data` | Stores `gigdocket.db`, WAL files, and `/data/receipts/` |

When using a **host bind mount** (common on Unraid `/mnt/user/appdata/gigdocket` or TrueNAS Scale datasets) instead of a named Docker/Podman volume, pre-create the directory and assign ownership to UID/GID `1000:1000`:

```bash
mkdir -p /path/to/gigdocket-data
chown -R 1000:1000 /path/to/gigdocket-data
```

In your NAS container template, map that host path to `/data`, keep `read_only` enabled with a `/tmp` tmpfs mount, publish port `3000` only to your reverse proxy network or `127.0.0.1`, and pass the environment variables from `.env.example`.

---

## Backup & Restore (WAL-Safe DB + `/data/receipts/`)

GigDocket stores **both** the SQLite WAL database (`gigdocket.db`) and uploaded receipt images (`/data/receipts/`) inside `/data`. Never copy a live `gigdocket.db` directly with `cp` while the container is running — use one of the WAL-safe methods below.

### Option 1 — One-Tap Admin UI Snapshot

1. Sign in as an admin and open **Account → Database Backup (Admin)**.
2. Tap **Download SQLite Backup** (`GET /api/admin/backup`).
3. The server creates a consistent snapshot using `VACUUM INTO`, verifies it with `PRAGMA quick_check`, and returns the SHA-256 digest in the `X-Backup-Sha256` response header.

> [!NOTE]
> The one-tap database snapshot backs up `gigdocket.db` only. Use Option 2 or Option 3 to back up `/data/receipts/` alongside the database.

### Option 2 — Nightly Automated `VACUUM INTO` Backup

Because GigDocket uses Node 24's built-in `node:sqlite`, you do **not** need `sqlite3` installed inside the container. You can run a live, integrity-checked snapshot to `/tmp/gigdocket-backup.db` (writable under `read_only: true`), copy it out, clean up any temporary `-wal`/`-shm` files, archive `/data/receipts/`, and prune backups older than 14 days.

Save this script (for example, `/usr/local/bin/gigdocket-backup.sh`, `chmod +x`):

```bash
#!/usr/bin/env bash
set -euo pipefail

# Set ENGINE to "podman" or "docker"
ENGINE="${ENGINE:-podman}"
COMPOSE_DIR="${COMPOSE_DIR:-/opt/gigdocket}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/gigdocket}"
SERVICE="${SERVICE:-gigdocket}"
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
TMP_SNAP="/tmp/gigdocket-backup.db"

mkdir -p "$BACKUP_DIR"

cleanup() {
  "$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" exec -T "$SERVICE" \
    rm -f "$TMP_SNAP" "${TMP_SNAP}-wal" "${TMP_SNAP}-shm" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# 1. Create a WAL-safe snapshot and run PRAGMA quick_check inside the container
"$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" exec -T "$SERVICE" \
  node --input-type=module -e '
    import fs from "node:fs";
    import { DatabaseSync } from "node:sqlite";
    const src = process.env.DB_PATH || "/data/gigdocket.db";
    const dst = "/tmp/gigdocket-backup.db";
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

# 2. Copy the verified DB snapshot out of the container
CID="$("$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" ps -q "$SERVICE")"
"$ENGINE" cp "$CID:$TMP_SNAP" "$BACKUP_DIR/gigdocket-$STAMP.db"

# 3. Archive /data/receipts/ (if present); EXIT trap removes $TMP_SNAP and sidecars
"$ENGINE" compose -f "$COMPOSE_DIR/compose.yaml" exec -T "$SERVICE" \
  sh -c 'if [ -d /data/receipts ]; then tar -C /data -czf - receipts; fi' \
  > "$BACKUP_DIR/gigdocket-receipts-$STAMP.tar.gz"
if [ ! -s "$BACKUP_DIR/gigdocket-receipts-$STAMP.tar.gz" ]; then
  rm -f "$BACKUP_DIR/gigdocket-receipts-$STAMP.tar.gz"
fi

# 5. Retain the last 14 days of backups
find "$BACKUP_DIR" -type f \( -name 'gigdocket-*.db' -o -name 'gigdocket-receipts-*.tar.gz' \) -mtime +14 -delete
```

Run it nightly via `cron` (`crontab -e`):

```cron
15 3 * * * ENGINE=podman COMPOSE_DIR=/opt/gigdocket BACKUP_DIR=/var/backups/gigdocket /usr/local/bin/gigdocket-backup.sh
```

Or trigger it from a `systemd` timer (`gigdocket-backup.service` + `gigdocket-backup.timer` with `OnCalendar=*-*-* 03:15:00` and `Persistent=true`). If you run backups as a Compose sidecar/one-shot container, mount the same `/data` volume read-only and write snapshots to a dedicated backup mount.

### Option 3 — Full Cold Volume Tar Backup

Briefly stop the container so SQLite flushes all WAL pages into `gigdocket.db`, then archive the entire volume:

```bash
podman compose down
podman run --rm -v gigdocket_gigdocket_data:/data:ro -v "$PWD":/backup alpine \
  tar -czf "/backup/gigdocket-full-$(date +%F).tar.gz" -C /data .
podman compose up -d
```

*(Replace `podman` with `docker` if using Docker.)*

### Restore Procedure

1. **Stop GigDocket** so nothing writes to `/data`:
   ```bash
   podman compose down
   ```
2. **Replace `gigdocket.db` and `/data/receipts/`** from your backup (either extract your full tar archive, or copy your `gigdocket-<timestamp>.db` to `/data/gigdocket.db` and extract `gigdocket-receipts-<timestamp>.tar.gz` into `/data/`).
3. **Delete any stale WAL/SHM sidecar files** — critical so SQLite does not replay old journal frames onto the restored database:
   ```bash
   rm -f /path/to/gigdocket-data/gigdocket.db-wal /path/to/gigdocket-data/gigdocket.db-shm
   ```
   *(For a named volume, run `podman run --rm -v gigdocket_gigdocket_data:/data alpine rm -f /data/gigdocket.db-wal /data/gigdocket.db-shm`.)*
4. **Fix ownership** if you use a host bind mount:
   ```bash
   chown -R 1000:1000 /path/to/gigdocket-data
   ```
5. **Start GigDocket** and verify with diagnostics:
   ```bash
   podman compose up -d
   podman compose exec gigdocket node --env-file-if-exists=.env dist/server/server/index.js --diagnostics
   ```

---

## Upgrading & Diagnostics Verification

GigDocket runs forward-only SQLite schema migrations automatically at startup inside `BEGIN IMMEDIATE` transactions.

1. *(Recommended)* Take a backup first (Option 1, 2, or 3 above).
2. Pull the new release image (update the tag in `compose.yaml` if pinned) and restart:
   ```bash
   podman compose pull
   podman compose up -d
   ```
   *(Or `docker compose pull && docker compose up -d` for Docker.)*
3. Run the read-only, privacy-scrubbed diagnostics CLI to confirm the upgrade:
   ```bash
   podman compose exec gigdocket node --env-file-if-exists=.env dist/server/server/index.js --diagnostics
   ```
   Confirm the JSON output reports:
   - `schemaVersion`: matches the new release schema
   - `quickCheck`: `"ok"`
   - `corruptFileCount`: `0`

If you run GigDocket directly on Node instead of in a container, run:

```bash
node --env-file-if-exists=.env dist/server/server/index.js --diagnostics
```
