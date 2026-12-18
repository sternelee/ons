# ons-relay on Cloudflare Workers

Cloudflare Workers + Durable Objects edition of `ons-relay`. It speaks the same
protocol as the Rust `ons-relay` binary, so the existing `ons-connector` and
built-in responsive Web/Mobile UI work unchanged:

```text
ons-connector (outbound WSS /agent) ──▶ Worker ──▶ RelayDO ◀── WSS /ws ── browser / native app
```

## Deploy

```sh
cd cloudflare
npm install
npx wrangler deploy
```

Optional access key (same value passed to `ons-connector --token`):

```sh
npx wrangler secret put ONS_RELAY_TOKEN
```

`wrangler deploy` prints `https://ons-relay.<your-subdomain>.workers.dev`.
Open that URL in a browser or phone, or use it as the Relay URL in One's
Machines → Remote Relay card (use `https://...` or `wss://...`).

Custom domain: uncomment `routes` in `wrangler.jsonc` and deploy.

Connector:

```sh
ons-connector --relay wss://ons-relay.<your-subdomain>.workers.dev \
  --token <access-key> --host-id my-mac --name "My Mac"
```

## Local development / tests

```sh
npm test           # protocol core tests (Node, no network)
npm run dev        # wrangler dev
```

After updating `ext/ons-native/web/index.html`, run `npm run sync-ui` to copy
the built-in Web/Mobile UI into the Worker bundle.

## Endpoints

- `GET /` — built-in responsive Web/Mobile UI
- `GET /healthz` — `{ok, edition, runtime:"cloudflare", version, protocol, agents, hosts}`
- `GET /api/hosts` — hosts and latest snapshots
- `WS /agent` — outbound connector registration and command/response relay
- `WS /ws?token=...` — browser/native client subscription and commands

## Notes

- The Worker uses one global SQLite-backed Durable Object (`RelayDO`) with the
  WebSocket Hibernation API. Host metadata and pending request routing are kept
  in Durable Object storage; live snapshots are refreshed every 2 seconds by the
  connector.
- `ONS_RELAY_TOKEN` is optional. Leave it unset for an open personal relay, or
  set it as a Wrangler secret to require an access key.
- The Rust `ons-relay` binary remains the option for VPS/Docker deployments.
