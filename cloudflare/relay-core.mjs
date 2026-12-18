// Core relay protocol shared by the Cloudflare Durable Object adapter and tests.
// It mirrors the Rust ons-relay v2 protocol:
//   connector  --WS /agent-->  relay  <--WS /ws?token=...--  browser / native client

export const VERSION = "2.0.0-worker";
export const PROTOCOL = 2;

export function nowMs() {
  return Date.now();
}

export function sanitizeHostId(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .split("")
    .filter((c) => /[A-Za-z0-9._-]/.test(c))
    .slice(0, 64)
    .join("");
  return cleaned || "connector";
}

function safeSend(ws, payload) {
  try {
    const text = typeof payload === "string" ? payload : JSON.stringify(payload);
    ws.send(text);
    return true;
  } catch {
    return false;
  }
}

function parseMessage(raw) {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function tokenOk(env, given) {
  const expected = env?.ONS_RELAY_TOKEN || env?.RELAY_TOKEN || "";
  if (!expected) return true;
  const a = String(given ?? "");
  const b = String(expected);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function snapshotFromResult(result) {
  if (!result || typeof result !== "object") return null;
  if (result.snapshot && typeof result.snapshot === "object") return result.snapshot;
  if (Array.isArray(result.agents) && Array.isArray(result.panes)) return result;
  return null;
}

export class RelayCore {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.pending = new Map();
    this.snapshots = new Map();
    this.lastSeen = new Map();
    this.hostMeta = new Map();
    this.metaLoaded = false;
    this.seq = 0;
  }

  sockets(tag) {
    try {
      const list = this.ctx.getWebSockets(tag);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  attachment(ws) {
    try {
      return ws.deserializeAttachment() || {};
    } catch {
      return {};
    }
  }

  setAttachment(ws, att) {
    try {
      ws.serializeAttachment(att);
    } catch {
      // Some runtimes/tests may not support attachments; in-memory behaviour still works.
    }
  }

  nextId(prefix) {
    this.seq += 1;
    return `${prefix}-${Date.now()}-${this.seq}`;
  }

  nextConnId() {
    this.seq += 1;
    return Date.now() * 1000 + (this.seq % 1000);
  }

  isOpen(ws) {
    return !(typeof ws.readyState === "number" && ws.readyState >= 2);
  }

  async storageGet(key) {
    try {
      return await this.ctx.storage?.get?.(key);
    } catch {
      return undefined;
    }
  }

  async storagePut(key, value) {
    try {
      await this.ctx.storage?.put?.(key, value);
    } catch {
      // Ignore storage failures; active requests still work in memory.
    }
  }

  async storageDelete(key) {
    try {
      await this.ctx.storage?.delete?.(key);
    } catch {
      // Ignore.
    }
  }

  async storageList(prefix) {
    try {
      const map = await this.ctx.storage?.list?.({ prefix });
      return map instanceof Map ? map : new Map(Object.entries(map || {}));
    } catch {
      return new Map();
    }
  }

  async ensureHostMeta() {
    if (this.metaLoaded) return;
    this.metaLoaded = true;
    const stored = await this.storageList("host:");
    for (const [, value] of stored) {
      if (value && value.hostId) this.hostMeta.set(value.hostId, value);
    }
  }

  async persistHost(hostId, name, lastSeen) {
    await this.ensureHostMeta();
    const meta = { hostId, name: name || hostId, lastSeen: lastSeen || nowMs() };
    this.hostMeta.set(hostId, meta);
    await this.storagePut(`host:${hostId}`, meta);
  }

  agentSocket(hostId, exclude = null) {
    let best = null;
    let bestConn = -1;
    for (const ws of this.sockets("agent")) {
      if (ws === exclude || !this.isOpen(ws)) continue;
      const att = this.attachment(ws);
      if (att.role !== "agent" || !att.hostId || att.hostId !== hostId) continue;
      const conn = Number(att.connId || 0);
      if (conn > bestConn) {
        best = ws;
        bestConn = conn;
      }
    }
    return best;
  }

  async hostSummaries() {
    await this.ensureHostMeta();
    const byHost = new Map();
    for (const ws of this.sockets("agent")) {
      if (!this.isOpen(ws)) continue;
      const att = this.attachment(ws);
      if (att.role !== "agent" || !att.hostId) continue;
      const conn = Number(att.connId || 0);
      const prev = byHost.get(att.hostId);
      if (!prev || conn > prev.conn) {
        byHost.set(att.hostId, {
          hostId: att.hostId,
          name: att.name || this.hostMeta.get(att.hostId)?.name || att.hostId,
          conn,
        });
      }
    }
    const ids = new Set([...this.hostMeta.keys(), ...byHost.keys()]);
    const list = [];
    for (const hostId of ids) {
      const active = byHost.get(hostId);
      const meta = this.hostMeta.get(hostId) || {};
      list.push({
        hostId,
        name: active?.name || meta.name || hostId,
        online: Boolean(active),
        lastSeen: this.lastSeen.get(hostId) ?? meta.lastSeen ?? nowMs(),
        snapshot: this.snapshots.get(hostId) ?? null,
      });
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }

  async broadcastHosts() {
    const msg = { t: "hosts", hosts: await this.hostSummaries() };
    for (const ws of this.sockets("client")) {
      if (!this.isOpen(ws)) continue;
      const att = this.attachment(ws);
      if (att.role === "client" && att.authenticated) safeSend(ws, msg);
    }
  }

  broadcastStatus(hostId, snapshot) {
    const msg = { t: "status", hostId, snapshot, at: nowMs() };
    for (const ws of this.sockets("client")) {
      if (!this.isOpen(ws)) continue;
      const att = this.attachment(ws);
      if (att.role !== "client" || !att.authenticated) continue;
      if (att.hostFilter && att.hostFilter !== hostId) continue;
      safeSend(ws, msg);
    }
  }

  clientById(clientId) {
    for (const ws of this.sockets("client")) {
      const att = this.attachment(ws);
      if (att.role === "client" && att.clientId === clientId) return ws;
    }
    return null;
  }

  attachAgent(ws) {
    this.setAttachment(ws, { role: "agent", connId: this.nextConnId() });
  }

  async attachClient(ws, queryToken) {
    const clientId = this.nextId("c");
    const authenticated = tokenOk(this.env, queryToken || "");
    const att = { role: "client", clientId, authenticated, hostFilter: null };
    this.setAttachment(ws, att);
    if (!authenticated) {
      safeSend(ws, { t: "auth_required", error: "access key required" });
    } else {
      safeSend(ws, { t: "hosts", hosts: await this.hostSummaries() });
    }
  }

  async onMessage(ws, raw) {
    const att = this.attachment(ws);
    if (att.role === "agent") return this.onAgentMessage(ws, raw);
    if (att.role === "client") return this.onClientMessage(ws, raw);
    return undefined;
  }

  async onAgentMessage(ws, raw) {
    const msg = parseMessage(raw);
    if (!msg) return;
    const att = this.attachment(ws);
    if (!att.hostId) {
      if (msg.t !== "register") {
        safeSend(ws, { t: "error", error: "first frame must be register" });
        try { ws.close(4001, "register required"); } catch {}
        return;
      }
      if (!tokenOk(this.env, msg.token)) {
        safeSend(ws, { t: "error", error: "invalid_relay_token" });
        try { ws.close(4401, "bad relay token"); } catch {}
        return;
      }
      const hostId = sanitizeHostId(msg.hostId || "connector");
      const name = String(msg.name || "").trim().slice(0, 64) || hostId;
      for (const other of this.sockets("agent")) {
        if (other === ws || !this.isOpen(other)) continue;
        const otherAtt = this.attachment(other);
        if (otherAtt.role === "agent" && otherAtt.hostId === hostId) {
          try { other.close(4000, "replaced by new connector"); } catch {}
        }
      }
      const next = {
        role: "agent",
        connId: att.connId || (this.seq += 1),
        hostId,
        name,
      };
      this.setAttachment(ws, next);
      this.lastSeen.set(hostId, nowMs());
      await this.persistHost(hostId, name, nowMs());
      safeSend(ws, { t: "registered", hostId, proto: PROTOCOL, version: VERSION });
      await this.broadcastHosts();
      safeSend(ws, { t: "command", requestId: "__snapshot__", action: "snapshot" });
      return;
    }

    const hostId = att.hostId;
    const t = msg.t;
    if (t === "status") {
      const snapshot = msg.snapshot ?? null;
      this.snapshots.set(hostId, snapshot);
      this.lastSeen.set(hostId, nowMs());
      await this.persistHost(hostId, att.name, nowMs());
      this.broadcastStatus(hostId, snapshot);
      return;
    }
    if (t === "response") {
      const requestId = String(msg.requestId || "");
      if (requestId === "__snapshot__") {
        const snapshot = snapshotFromResult(msg.result);
        if (snapshot) {
          this.snapshots.set(hostId, snapshot);
          this.lastSeen.set(hostId, nowMs());
          this.broadcastStatus(hostId, snapshot);
        }
        return;
      }
      if (!requestId) return;
      let req = this.pending.get(requestId);
      if (!req) {
        req = await this.storageGet(`pending:${requestId}`);
      }
      if (!req) return;
      this.pending.delete(requestId);
      await this.storageDelete(`pending:${requestId}`);
      if (msg.ok === true) {
        const snapshot = snapshotFromResult(msg.result);
        if (snapshot) {
          this.snapshots.set(hostId, snapshot);
          this.lastSeen.set(hostId, nowMs());
          this.broadcastStatus(hostId, snapshot);
        }
      }
      const client = this.clientById(req.clientId);
      if (client) {
        const out = { ...msg, t: "response", hostId: req.hostId };
        safeSend(client, out);
      }
      return;
    }
    if (t === "ping") {
      safeSend(ws, { t: "pong", at: nowMs() });
      return;
    }
    if (t === "pong") return;
  }

  async onClientMessage(ws, raw) {
    const msg = parseMessage(raw);
    if (!msg) return;
    const att = this.attachment(ws);
    if (att.role !== "client") return;
    const t = msg.t;
    if (t === "auth") {
      if (tokenOk(this.env, msg.token)) {
        const next = { ...att, authenticated: true };
        this.setAttachment(ws, next);
        safeSend(ws, { t: "hosts", hosts: await this.hostSummaries() });
      } else {
        safeSend(ws, { t: "error", error: "invalid_access_key" });
        try { ws.close(4401, "bad token"); } catch {}
      }
      return;
    }
    if (!att.authenticated) return;
    if (t === "subscribe") {
      const hostId = typeof msg.hostId === "string" ? msg.hostId : "";
      const next = { ...att, hostFilter: hostId || null };
      this.setAttachment(ws, next);
      if (hostId) {
        const snapshot = this.snapshots.get(hostId);
        if (snapshot != null) {
          safeSend(ws, { t: "status", hostId, snapshot, at: nowMs() });
        }
      }
      return;
    }
    if (t === "command") {
      const hostId = typeof msg.hostId === "string" ? msg.hostId : "";
      const requestId = String(msg.requestId || this.nextId("req"));
      const target = this.agentSocket(hostId);
      if (!target) {
        safeSend(ws, { t: "response", requestId, hostId, ok: false, error: "host_offline" });
        return;
      }
      const req = { clientId: att.clientId, hostId };
      this.pending.set(requestId, req);
      await this.storagePut(`pending:${requestId}`, req);
      const forward = { ...msg, t: "command", requestId, hostId };
      if (!safeSend(target, forward)) {
        this.pending.delete(requestId);
        await this.storageDelete(`pending:${requestId}`);
        safeSend(ws, { t: "response", requestId, hostId, ok: false, error: "connector_disconnected" });
      }
      return;
    }
    if (t === "ping") {
      safeSend(ws, { t: "pong", at: nowMs() });
    }
  }

  async onClose(ws) {
    const att = this.attachment(ws);
    try { ws.readyState = 3; } catch {}
    if (att.role !== "agent" || !att.hostId) return;
    const hostId = att.hostId;
    const remaining = this.agentSocket(hostId, ws);
    if (remaining) return; // replaced by a newer connector; host stays online

    this.lastSeen.set(hostId, nowMs());
    await this.persistHost(hostId, att.name, nowMs());

    // Fail requests waiting on this host, both in-memory and hibernated ones.
    const failed = [];
    for (const [requestId, req] of this.pending) {
      if (req.hostId === hostId) {
        failed.push([requestId, req]);
        this.pending.delete(requestId);
      }
    }
    const stored = await this.storageList("pending:");
    for (const [key, req] of stored) {
      if (req && req.hostId === hostId) {
        const requestId = key.startsWith("pending:") ? key.slice(8) : key;
        failed.push([requestId, req]);
        await this.storageDelete(key);
      }
    }
    for (const [requestId, req] of failed) {
      await this.storageDelete(`pending:${requestId}`);
      const client = this.clientById(req.clientId);
      if (client) {
        safeSend(client, { t: "response", requestId, hostId, ok: false, error: "host_offline" });
      }
    }
    await this.broadcastHosts();
  }
}

export async function handleDoFetch(core, request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const upgrade = (request.headers.get("upgrade") || "").toLowerCase() === "websocket";

  if (upgrade) {
    if (path === "/agent" || path === "/connector") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      core.ctx.acceptWebSocket(server, ["agent"]);
      core.attachAgent(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (path === "/ws") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      core.ctx.acceptWebSocket(server, ["client"]);
      await core.attachClient(server, url.searchParams.get("token") || "");
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type",
      },
    });
  }

  const headers = {
    "content-type": "application/json",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  };
  if (path === "/healthz") {
    const hosts = await core.hostSummaries();
    const online = hosts.filter((h) => h.online).length;
    return new Response(JSON.stringify({
      ok: true,
      edition: "ons-relay",
      runtime: "cloudflare",
      version: VERSION,
      protocol: PROTOCOL,
      agents: online,
      hosts,
    }), { status: 200, headers });
  }
  if (path === "/api/hosts") {
    const hosts = await core.hostSummaries();
    return new Response(JSON.stringify({ ok: true, hosts }), { status: 200, headers });
  }
  return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers });
}
