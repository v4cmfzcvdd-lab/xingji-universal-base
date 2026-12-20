# Xingji Universal Industry Application Base v0.1.0 + AI Custom Development Assistant

An open-source, self-hosted AI commerce base for the WeChat ecosystem: an **Express + SQLite** backend, a **React + Vite** H5 storefront and admin console, a native WeChat Mini Program, and built-in AI listing, image studio, WeChat ClawBot, an ops agent, referral / lottery campaigns, orders / membership / payments, and an **AI Custom Development Assistant**.

The primary documentation is in Chinese — see [README.md](README.md) and the [docs](docs/) directory.

## Highlights

- **H5 storefront & admin console** — product detail design, cart, checkout, orders, member center, activities; dashboard, AI listing, products, campaigns, orders, Bot assistant, ops & security, mini-program release, system settings, AI custom development.
- **Native WeChat Mini Program** — storefront pages plus an admin flow (login, AI listing review); shares the same API.
- **AI listing pipeline** — barcode / name / note / product photo → title, selling points, detail-page design and price range → human review → publish after confirming the price. In production an unconfigured or failing model returns an explicit error (no local template fallback).
- **Image studio** — AI retouching for the main product image plus three locally composed detail images.
- **Same-brand, same-model price comparison** — uses an authorized price API configured in the admin console; no fabricated quotes.
- **WeChat ClawBot (iLink)** — scan-to-bind QR code, long polling, AI listing from photos in WeChat, image retouching, stock lookup, price confirmation; free-form messages go to the built-in ops agent.
- **Built-in ops agent** — OpenAI-compatible function calling with 11 system tools (business overview, daily report, orders, inventory, activities, server status, security report, audit, alerts, resolve alert, controlled security remediation); tool calls are audited.
- **Security audit / watchdog / backups** — audit scoring and alerts, watchdog (heap / RSS / disk / event loop / DB / 5xx), alert cooldown and recovery, daily backups (14 kept by default), daily operations report, external watchdog, audit log.
- **Referral & lotteries** — pluggable activity engine (`wheel`, `lottery`, `queue`, `referral`); "refer 3, get back 1" tiers, queued lottery after the threshold, coupon / points / balance, voucher kinds.
- **WeChat login & WeChat Pay** — official account OAuth, mini-program `jscode2session`, WeChat Pay APIv3 JSAPI prepay, `paySign`, callback verification and decryption, idempotent settlement, active order query fallback. Requires your own merchant credentials and a real-account integration test.
- **Enterprise WeChat Bot** — intelligent bot long connection or URL callback, self-built app callback, generic relay, notification webhook, admin-confirmed identity binding.
- **Mini Program release** — release token + scan-and-confirm page, `miniprogram-ci` upload (injecting and restoring the runtime API address), review is completed on the WeChat platform.
- **System settings center** — 7 groups, write-only secrets, hot-applied settings.
- **AI Custom Development Assistant (new in v0.1.0)** — requirement → model plan → human confirm → sandboxed edits via restricted file tools → `npm test` + `npm run build` → diff review → explicit confirm to publish → rollback. See [docs/AI_DEV.md](docs/AI_DEV.md).
- **Remote MCP (new in v0.1.0)** — a Streamable HTTP JSON-RPC 2.0 endpoint `/mcp` with read-only business data tools and the AI custom development loop. See [docs/MCP.md](docs/MCP.md).

## Architecture

- **Backend**: Node.js ≥ 20.9 (ESM), Express 4, better-sqlite3 (SQLite, WAL), JWT, helmet, express-rate-limit, sharp.
- **Frontend**: React 18, React Router (HashRouter), Vite 5, TypeScript 5.7.
- **Mini Program**: native WXML / WXSS / JS.
- **Deployment**: single process, single instance; scheduler and watchdog run inside the Node process. systemd / PM2 / Nginx / external watchdog templates are in `deploy/`.

## Quick start

Requires **Node.js ≥ 20.9** and npm 10+.

```bash
npm ci
cp .env.example .env
# Edit .env; at minimum set the production values below
npm run build
npm start          # default http://127.0.0.1:8787
```

Minimum environment variables for an internet-facing deployment:

| Variable | Notes |
|---|---|
| `NODE_ENV=production` | Production mode; rejects weak secrets and disables test fixtures. |
| `JWT_SECRET` | Random, ≥ 32 chars (e.g. `openssl rand -hex 32`). |
| `ADMIN_PASSWORD` | Independent strong password, ≥ 12 chars. |
| `PUBLIC_BASE_URL` | Public HTTPS URL, e.g. `https://<your-domain>`. |
| `DATA_DIR` | Runtime data directory (default `data`): SQLite, uploads, backups, AI dev sandboxes. |

`PORT` defaults to `8787` and `HOST` to `127.0.0.1`. The first start only creates the admin account — no demo products or orders (test fixtures are written only when `NODE_ENV=test`). For a local H5 preview without WeChat OAuth, you may temporarily set `H5_GUEST_ACCESS=true`.

Entry points:

- H5 storefront: `http://127.0.0.1:8787/#/shop`
- Admin console: `http://127.0.0.1:8787/#/admin/login`
- AI custom development: `http://127.0.0.1:8787/#/admin/ai-dev`
- Health check: `GET http://127.0.0.1:8787/api/health`

## Tests & build

```bash
npm test          # backend tests (node:test)
npm run build     # tsc --noEmit + vite build
npm run check     # both
```

On Node 20.18 the v0.1.0 repository currently passes **65 tests** and the build. Tests use an isolated temporary `DATA_DIR` and local stubs — they do not represent a real merchant integration.

## Production notes

- Set `NODE_ENV=production`, a strong random `JWT_SECRET` and a unique `ADMIN_PASSWORD`; the server refuses to start otherwise.
- Terminate TLS with a reverse proxy (e.g. Nginx), keep `HOST=127.0.0.1`, never commit `.env`, restrict access to `DATA_DIR` and backups, and keep a single instance.
- Configure AI / WeChat / payment / price comparison / Bot credentials in the admin **System Settings**; secrets are write-only and not echoed back.
- Read [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), [docs/SECURITY.md](docs/SECURITY.md) and the “Known limitations” section of [README.md](README.md) before going live.

## Docs

- [README.md](README.md) — full Chinese documentation (features, quick start, configuration, limits)
- [docs/AI_DEV.md](docs/AI_DEV.md) — AI custom development assistant
- [docs/MCP.md](docs/MCP.md) — remote MCP and optional stdio bridge
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), [docs/SECURITY.md](docs/SECURITY.md)
- [docs/WECHAT_SETUP.md](docs/WECHAT_SETUP.md), [docs/WECHAT_PAY_SETUP.md](docs/WECHAT_PAY_SETUP.md), [docs/WECHAT_CLAWBOT.md](docs/WECHAT_CLAWBOT.md)
- [docs/OPS_AGENT.md](docs/OPS_AGENT.md), [docs/PRICE_COMPARE_API.md](docs/PRICE_COMPARE_API.md), [docs/ACTIVITY_PLUGINS.md](docs/ACTIVITY_PLUGINS.md)
- [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), [SUPPORT.md](SUPPORT.md), [SECURITY.md](SECURITY.md)

## License

[Apache License 2.0](LICENSE) — Copyright 2026 Xingji Contributors (see [NOTICE](NOTICE)).
