# Security model

Finance Console handles banking credentials, so it is built to keep them away from disk in plain text, from the browser and from logs.

| Topic | Implementation |
|---|---|
| Credentials | Never in `compose.yml`, `.env`, environment variables or `docker inspect`. Stored only encrypted in `/data/vault.json`. |
| Encryption | AES-256-GCM. The key is derived with scrypt (N=2¹⁷, r=8) from the master passphrase, which itself is never stored. |
| Multiple users | Every user has a small vault (`/data/users/<id>.json`) that only contains the data key, protected by their own passphrase. Credentials are additionally stored encrypted with the data key (`/data/secret.enc`). The owner never learns other users' passphrases. |
| App data | Settings, notes, budgets, reports and history are stored encrypted with the data key (`/data/store.enc`, `/data/reports/`). |
| Runtime | Data is decrypted in memory only after unlocking. comdirect tokens exist only in memory. |
| Auto-lock | After `AUTO_LOCK_MINUTES` without activity: close the vault, revoke the comdirect token, end all web sessions. |
| Web login | HttpOnly + SameSite=Strict cookie (Secure with TLS), CSRF token, same-origin check. After 5 failed attempts the client IP is blocked for 15 minutes, then exponentially longer. |
| Network | HTTPS only (TLS ≥ 1.2) unless `TLS=off` behind a proxy. `ALLOWED_NETWORKS` acts as an IP allow-list (private ranges by default). |
| Browser | Strict Content-Security-Policy (`script-src 'self'`, `style-src 'self'`), no external scripts, fonts or trackers. HTML documents from the Postbox are shown in a sandbox. |
| Bank lock protection | Max. 3 bank logins per 30 minutes, no automatic retries (comdirect locks access after 5 unused TAN challenges). |
| Trading | Off by default (`TRADING_ENABLED=false`, always off in demo mode). When enabled every order runs through cost disclosure → validation → explicit confirmation → TAN. |
| Integrations | Paperless token and SMTP password are stored encrypted and are never sent back to the browser. |
| Container | Non-root user, read-only root file system, `cap_drop: ALL`, `no-new-privileges`, PID and memory limits, no package manager in the image. |
| Audit log | `/data/audit.log` records unlocks, logins, users, document downloads and orders – without secrets. Visible to the owner under *Sicherheit*. |

## Recommendations

- Use a long, unique master passphrase (a password manager helps).
- Keep the app in your LAN or behind a VPN; do not port-forward it.
- Keep `TRADING_ENABLED=false` unless you really need it.
- Back up the data volume and keep the passphrase separately.
- Update the image regularly (`docker compose pull && docker compose up -d`).

Found a vulnerability? Please follow [SECURITY.md](../SECURITY.md).
