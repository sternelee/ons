// ons-relay — Cloudflare Workers + Durable Objects edition.
//
//   connector --WSS /agent--> Worker --> RelayDO (single global DO)
//   browser   --WSS /ws--->   Worker --> RelayDO
//
// Environment / secrets:
//   ONS_RELAY_TOKEN  optional shared access key (also accepts RELAY_TOKEN)

import { DurableObject } from "cloudflare:workers";
import webUi from "./index.html";
import { RelayCore, handleDoFetch } from "./relay-core.mjs";

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
};

export class RelayDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new RelayCore(ctx, env);
  }

  async fetch(request) {
    return handleDoFetch(this.core, request);
  }

  async webSocketMessage(ws, message) {
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    await this.core.onMessage(ws, raw);
  }

  async webSocketClose(ws) {
    await this.core.onClose(ws);
  }

  async webSocketError(ws) {
    await this.core.onClose(ws);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if ((request.method === "GET" || request.method === "HEAD") && (url.pathname === "/" || url.pathname === "/index.html")) {
      return new Response(request.method === "HEAD" ? null : webUi, { status: 200, headers: HTML_HEADERS });
    }
    const id = env.RELAY.idFromName("global");
    const stub = env.RELAY.get(id);
    return stub.fetch(request);
  },
};

