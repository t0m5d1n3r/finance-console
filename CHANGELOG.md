# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] – 2026-12-11

First public release.

### Added
- comdirect REST API: accounts, transactions, depot, orders, trading (off by default), Postbox, API explorer
- Encrypted credential vault (AES-256-GCM, scrypt) and encrypted app data
- Multi-user with roles (owner, member, read-only), invitation codes, overview of signed-in users and sessions
- Overview, analysis, planning (forecast, subscription & contract radar with jump to transactions, budgets, savings goals, tags)
- Depot extras: dividend calendar, tax-free allowance, advance lump-sum tax estimate, allocation targets
- Taxes: 21 tax groups with form hints, per-year document checklist, tax package ZIP
- Automation: Postbox → Paperless-ngx, monthly PDF report by e-mail and/or Paperless
- Export center (CSV, JSON, HTML report, Postbox PDFs as ZIP)
- 19 colour themes × light/dark and 10 styles
- Demo mode (`DEMO_MODE=true`) with fictional data
- Multi-arch Docker image (amd64, arm64) on GitHub Container Registry
