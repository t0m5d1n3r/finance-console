# Contributing

Thanks for helping! Bug reports, ideas and pull requests are welcome.

## Ground rules

- **No real banking data** in issues, logs, screenshots or tests. Use the demo mode (`DEMO_MODE=true`) – it provides fictional accounts and transactions.
- **No runtime dependencies.** The app uses only the Node.js standard library and vanilla JavaScript in the browser. Please keep it that way.
- **Strict CSP.** No inline scripts or styles, no external resources.
- The user interface is German; code comments may be German or English.

## Getting started

```bash
git clone https://github.com/t0m5d1n3r/finance-console.git && cd finance-console
DEMO_MODE=true TLS=off DATA_DIR=./data node app/server.mjs     # http://localhost:8443
```

Requires Node.js 22 or newer.

## Before opening a pull request

```bash
node --test "test/*.test.mjs"          # all tests must pass
docker build -t finance-console:dev .
```

- Keep changes focused; describe what and why in the PR.
- Add or extend tests in `test/` for new logic (the demo bank in `app/demo/` is available to tests).
- Update `README.md` / `README.de.md` and `CHANGELOG.md` if behaviour or configuration changes.
- If the UI changes visibly, regenerate the screenshots with `node scripts/screenshots.mjs`.

## Adding another bank

Bank access is encapsulated in `app/comdirect.mjs` (client with `startLogin`, `status`, `call`, `logout`) and `app/fetchers.mjs`. A new bank needs a client with the same interface plus a mapping of its data to the comdirect-like structures used by the frontend. Please open an issue first to discuss the approach.
