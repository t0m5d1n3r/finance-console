<div align="center">

<img src="app/public/icon.svg" width="72" alt="">

# Finance Console

**Self-hosted web app for your comdirect accounts and depot – encrypted, multi-user, zero dependencies.**

[![CI](https://github.com/t0m5d1n3r/finance-console/actions/workflows/ci.yml/badge.svg)](https://github.com/t0m5d1n3r/finance-console/actions/workflows/ci.yml)
[![Docker image](https://github.com/t0m5d1n3r/finance-console/actions/workflows/docker.yml/badge.svg)](https://github.com/t0m5d1n3r/finance-console/pkgs/container/finance-console)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 22](https://img.shields.io/badge/node-22-339933?logo=node.js&logoColor=white)
![Platforms](https://img.shields.io/badge/platform-amd64%20%7C%20arm64-informational)

🇬🇧 English · [🇩🇪 Deutsch](README.de.md)

<img src="docs/images/dashboard.png" alt="Dashboard" width="900">

</div>

Finance Console runs as a single hardened Docker container in your home network. It talks to the official **comdirect REST API**, keeps your credentials in an encrypted vault and turns your bank data into budgets, forecasts, subscription alerts, tax overviews and monthly reports – without any cloud service, tracker or external library.

> [!NOTE]
> The user interface is in **German** (the supported bank is German). This README is available in English and [German](README.de.md).

> [!IMPORTANT]
> This is an independent community project. It is **not affiliated with, endorsed by or supported by comdirect bank AG**. "comdirect" is a trademark of its respective owner. Use at your own risk.

## Table of contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Try the demo](#try-the-demo)
- [First setup](#first-setup)
- [Configuration](#configuration)
- [Updating, backup and removal](#updating-backup-and-removal)
- [Security](#security)
- [FAQ](#faq)
- [Development](#development)
- [Contributing](#contributing) · [License](#license)

## Features

| Area | What you get |
|---|---|
| **Overview** | Net worth, cash, depot value, total and daily gain/loss, net-worth history, allocation donut, biggest moves of the day |
| **Accounts** | Balances; transactions for any period (all pages loaded), search, filters, notes & `#tags` per transaction, CSV (Excel/international) and JSON export |
| **Analysis** | Income/expenses per month, balance history, savings rate, spending by category (editable rules), top payees, recurring payments with fixed costs per month |
| **Planning** | Balance forecast until month end, **subscription & contract radar** (price increases, new/missing debits, possible double debits – click to jump to the transactions), budgets with traffic lights, savings goals, tag reports |
| **Depot** | Positions, depot transactions, dividend calendar, tax-free allowance usage, advance lump-sum tax estimate, costs, allocation by region/type/sector with rebalancing hints |
| **Orders & trading** | Order book, cancel orders; trading with cost disclosure, validation and TAN – **disabled by default** |
| **Postbox** | List, view and download documents (PDF) |
| **Taxes** | Yearly overview of 21 tax-relevant groups with the matching German tax form, **document checklist** per year, **tax package** (PDF + Excel CSV + Postbox documents as ZIP) |
| **Automation** | After each login: new Postbox PDFs to **Paperless-ngx**, **monthly PDF report** by e-mail (SMTP) and/or to Paperless |
| **Export center** | Any period, CSV/JSON, accounts, depot, orders, history, HTML report and Postbox PDFs in one ZIP |
| **Multi-user** | Owner, member and read-only roles with invitation codes; each user has their own passphrase; overview of signed-in users and sessions |
| **Design** | 19 colour themes (light/dark/auto) and 10 styles (e.g. Corporate, Glass, Neumorphism, Cyberpunk, Terminal, High contrast) |
| **API explorer** | Read-only access to all supported comdirect endpoints as JSON |

## Screenshots

| | |
|---|---|
| <img src="docs/images/planung.png" alt="Planning"><br>**Planning:** forecast, subscription radar, budgets | <img src="docs/images/radar-jump.png" alt="Radar jump"><br>**Radar click** jumps to the matching transactions |
| <img src="docs/images/analyse.png" alt="Analysis"><br>**Analysis** | <img src="docs/images/depot.png" alt="Depot"><br>**Depot** |
| <img src="docs/images/steuern.png" alt="Taxes"><br>**Taxes** with document checklist | <img src="docs/images/sicherheit.png" alt="Security"><br>**Security:** users and sessions |
| <img src="docs/images/design-picker.png" alt="Design picker"><br>**Design picker** | <img src="docs/images/theme-cyberpunk.png" alt="Cyberpunk theme"><br>Cyberpunk style |
| <img src="docs/images/theme-glas.png" alt="Glass theme"><br>Glass style | <img src="docs/images/dashboard-dark.png" alt="Dark mode"><br>Dark mode |

<details>
<summary>More: accounts, automation, login, mobile</summary>

<img src="docs/images/konten.png" alt="Accounts" width="800">
<img src="docs/images/automatik.png" alt="Automation" width="800">
<img src="docs/images/login.png" alt="Login" width="800">
<img src="docs/images/mobile.png" alt="Mobile" width="300">

</details>

All screenshots show the built-in demo mode with fictional data.

## Requirements

| | |
|---|---|
| **Host** | Any Linux/Windows/macOS machine with **Docker 20.10+** and **Docker Compose v2** (also Portainer, Unraid, Synology, TrueNAS, Proxmox LXC/VM …) |
| **CPU** | `linux/amd64` or `linux/arm64` (Raspberry Pi 4/5 works) |
| **Resources** | ~100 MB RAM (limit 512 MB), < 100 MB disk |
| **Bank** | A comdirect account with **REST API access** (client ID and client secret from the comdirect developer area, see [FAQ](#faq)) and an activated **push-TAN or photoTAN** app |
| **Browser** | Any current browser (Chrome, Edge, Firefox, Safari), desktop or mobile |
| **Optional** | Paperless-ngx, an SMTP account, a reverse proxy |

No Node.js, database or other software is needed on the host – everything is inside the image.

## Quick start

```bash
mkdir finance-console && cd finance-console
curl -fsSLO https://raw.githubusercontent.com/t0m5d1n3r/finance-console/main/compose.yml
docker compose up -d
docker logs finance-console     # shows the setup code and the certificate fingerprint
```

Open **`https://<your-docker-host>:8443`**, accept the self-signed certificate (compare the fingerprint from the log) and follow the [first setup](#first-setup).

<details>
<summary>Without compose (<code>docker run</code>)</summary>

```bash
docker run -d --name finance-console --restart unless-stopped \
  -p 8443:8443 -v finance-console-data:/data \
  --read-only --tmpfs /tmp:size=16m --cap-drop ALL --security-opt no-new-privileges:true \
  ghcr.io/t0m5d1n3r/finance-console:latest
```
</details>

<details>
<summary>Build the image yourself</summary>

```bash
git clone https://github.com/t0m5d1n3r/finance-console.git && cd finance-console
docker compose -f compose.yml -f compose.build.yml up -d --build
```
</details>

## Try the demo

Want to look around first? Start it with fictional accounts, transactions and depot – no bank credentials required:

```bash
docker run --rm -p 8443:8443 -e DEMO_MODE=true ghcr.io/t0m5d1n3r/finance-console:latest
```

Open `https://localhost:8443`, enter the setup code from the console output and choose a passphrase. Click **Verbinden** – the push-TAN approval is simulated.

## First setup

1. Open the app. The setup page asks for the **setup code** (from `docker logs finance-console` or the file `setup-token` in the data volume). It protects a fresh installation from strangers in your network.
2. Enter your comdirect **client ID, client secret, account number (Zugangsnummer) and PIN**, then choose a **master passphrase** (min. 12 characters). Everything is encrypted with it immediately.
3. Sign in with the passphrase and click **Verbinden**. Approve the push-TAN in the comdirect app – done.
4. Optional: invite more people under **Sicherheit → Benutzer**, configure Paperless/e-mail under **Automatik**, pick a look under **🎨 Design**.

> [!WARNING]
> The master passphrase **cannot be recovered**. If you lose it, delete the volume and set the app up again – your bank data is still at the bank, only local settings (budgets, notes, reports) are lost.

## Configuration

Everything is optional. Create a `.env` next to `compose.yml` ([template](.env.example)) and run `docker compose up -d` again.

| Variable | Default | Description |
|---|---|---|
| `HTTPS_PORT` | `8443` | Port on the Docker host |
| `BIND_ADDRESS` | `0.0.0.0` | Host interface (`127.0.0.1` = only local, e.g. behind a reverse proxy on the same host) |
| `PUBLIC_HOST` | – | Hostnames/IPs added to the self-signed certificate, comma separated |
| `ALLOWED_NETWORKS` | private ranges | Client networks allowed to connect (CIDR). Default: `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8` |
| `AUTO_LOCK_MINUTES` | `15` | Lock the vault and end all sessions after inactivity |
| `TRADING_ENABLED` | `false` | Allow placing/changing/cancelling orders (**real money**) |
| `DEMO_MODE` | `false` | Fictional data instead of a real bank connection |
| `TLS` | `on` | `off` only behind an HTTPS reverse proxy |
| `TRUST_PROXY` | `false` | Use `X-Forwarded-For` for client IPs (only behind a trusted proxy) |
| `TZ` | `Europe/Berlin` | Time zone (logs, monthly report) |
| `CONTAINER_NAME` | `finance-console` | Container name |
| `RESTART_POLICY` | `unless-stopped` | Docker restart policy |
| `MEM_LIMIT` | `512m` | Memory limit |
| `DATA_VOLUME` | `finance-console-data` | Name of the Docker volume |
| `IMAGE` | `ghcr.io/t0m5d1n3r/finance-console:latest` | Image to run |

Bank credentials **never** go into `.env` – they are entered in the browser only.

More: [reverse proxy and own certificates](docs/reverse-proxy.md) · [security model](docs/security.md)

## Updating, backup and removal

```bash
docker compose pull && docker compose up -d     # update
docker compose down                             # stop (data stays in the volume)
docker compose down -v                          # remove including all data
```

**Backup:** the volume `finance-console-data` contains everything (encrypted vault, encrypted settings and reports, audit log, certificate). Back it up while the container is stopped, e.g.

```bash
docker run --rm -v finance-console-data:/data -v "$PWD":/backup alpine tar czf /backup/finance-console-backup.tgz -C /data .
```

The backup is useless without your passphrase – keep both safe.

## Security

- Credentials are stored only **encrypted** (AES-256-GCM, key derived with scrypt from your passphrase) – never in env variables, compose files or `docker inspect`.
- Bank tokens live **only in memory**; auto-lock revokes them.
- HTTPS only, strict Content-Security-Policy, CSRF protection, brute-force lockout, IP allow-list (private networks by default).
- Max. 3 bank login attempts per 30 min to avoid an online-banking lock.
- Container runs as non-root with read-only file system, no capabilities and resource limits.
- **Trading is off** by default; if enabled every order needs cost disclosure, explicit confirmation and a TAN.

Details: [docs/security.md](docs/security.md) · Report vulnerabilities: [SECURITY.md](SECURITY.md)

> [!CAUTION]
> Do not expose the app directly to the internet. Use it in your home network or via VPN (WireGuard, Tailscale …).

## FAQ

<details>
<summary><b>How do I get a client ID and client secret?</b></summary>

comdirect offers private customers free access to its REST API. Request it in comdirect online banking (search for "REST API" / "API-Zugang"); afterwards you get a client ID and a client secret. comdirect publishes the API documentation on its developer website. The exact menu path may change – if in doubt, ask comdirect support.
</details>

<details>
<summary><b>Why is there a browser warning about the certificate?</b></summary>

The container creates a self-signed certificate on first start. Compare the SHA-256 fingerprint in `docker logs finance-console` and accept it, put your own certificate into the volume, or run the app behind a reverse proxy with a trusted certificate – see [docs/reverse-proxy.md](docs/reverse-proxy.md).
</details>

<details>
<summary><b>"Zugriff aus diesem Netz nicht erlaubt" (403)</b></summary>

Your client IP is not in `ALLOWED_NETWORKS`. Add your network (e.g. `100.64.0.0/10` for Tailscale) or, behind a reverse proxy, set `TRUST_PROXY=true` so the real client IP is used.
</details>

<details>
<summary><b>Where do I find the setup code again?</b></summary>

`docker logs finance-console`, or `docker exec finance-console cat /data/setup-token`. It disappears once the setup is done.
</details>

<details>
<summary><b>I forgot my passphrase.</b></summary>

Owner: there is no recovery by design. Remove the volume (`docker compose down -v`) and set up again. Other users: the owner creates a new invitation code under *Sicherheit → Benutzer*.
</details>

<details>
<summary><b>Do I have to approve a push-TAN every time?</b></summary>

Yes – comdirect requires a TAN for every new API session. The app keeps the session alive while you use it and ends it on auto-lock.
</details>

<details>
<summary><b>Does the app send data anywhere?</b></summary>

No. It only talks to the comdirect API and – if you configure them – to your own Paperless-ngx and SMTP server. No telemetry, no external fonts or scripts.
</details>

<details>
<summary><b>Can several people use it?</b></summary>

Yes. The owner invites users with the roles *Mitglied* (member) or *Nur lesen* (read-only). Everyone has their own passphrase; the bank connection is approved via push-TAN on the account holder's phone.
</details>

<details>
<summary><b>Which other banks are supported?</b></summary>

Currently only comdirect. Support for further banks is being evaluated – feel free to open an issue.
</details>

<details>
<summary><b>Is this tax advice?</b></summary>

No. The tax overview, checklist and estimates are aids for collecting documents, without warranty.
</details>

## Development

No build step, no npm dependencies – only **Node.js 22+**.

```bash
git clone https://github.com/t0m5d1n3r/finance-console.git && cd finance-console
DEMO_MODE=true TLS=off DATA_DIR=./data node app/server.mjs     # http://localhost:8443
node --test "test/*.test.mjs"                                              # run all tests
node scripts/screenshots.mjs                                   # regenerate docs/images (needs Chrome/Edge)
```

| Path | Content |
|---|---|
| `app/server.mjs` | HTTP(S) server, API, sessions, vault handling |
| `app/comdirect.mjs` | comdirect REST API client (OAuth, session TAN, refresh) |
| `app/public/` | Frontend (vanilla JS, no framework), themes |
| `app/public/insights.mjs` | Budgets, radar, forecast, tax rules (shared by server and browser) |
| `app/demo/` | Demo bank with fictional data (also used by the tests) |
| `test/` | Integration and unit tests (`node --test`) |

## Contributing

Issues and pull requests are welcome – see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) – provided "as is", without warranty. You are responsible for any actions taken with your bank account.
