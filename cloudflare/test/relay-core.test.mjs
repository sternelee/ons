import assert from "node:assert/strict";
import test from "node:test";
import { RelayCore, handleDoFetch, sanitizeHostId } from "../relay-core.mjs";

class FakeWebSocket {
  constructor() {
    this.readyState = 1;
    this.attachment = null;
    this.sent = [];
    this.closed = null;
  }
  send(text) {
    if (this.readyState >= 2) throw new Error("closed");
    this.sent.push(JSON.parse(text));
  }
  close(code, reason) {
    this.closed = { code, reason };
    this.readyState = 3;
  }
  serializeAttachment(value) {
    this.attachment = value;
  }
  deserializeAttachment() {
    return this.attachment;
  }
  last() {
    return this.sent[this.sent.length - 1];
  }
  take() {
    const out = this.sent;
    this.sent = [];
    return out;
  }
}

class FakeStorage {
  constructor() {
    this.map = new Map();
  }
  async get(key) {
    return this.map.get(key);
  }
  async put(key, value) {
    this.map.set(key, value);
  }
  async delete(key) {
    this.map.delete(key);
  }
  async list({ prefix = "" } = {}) {
    const out = new Map();
    for (const [k, v] of this.map) if (k.startsWith(prefix)) out.set(k, v);
    return out;
  }
}

class FakeCtx {
  constructor() {
    this.sockets = [];
    this.storage = new FakeStorage();
  }
  acceptWebSocket(ws, tags = []) {
    ws.tags = tags;
    this.sockets.push(ws);
  }
  getWebSockets(tag) {
    return tag ? this.sockets.filter((ws) => ws.tags?.includes(tag)) : [...this.sockets];
  }
  remove(ws) {
    this.sockets = this.sockets.filter((item) => item !== ws);
  }
}

function makeEnv(token = "secret") {
  return { ONS_RELAY_TOKEN: token };
}

test("sanitizes host ids", () => {
  assert.equal(sanitizeHostId(" my host/1 "), "myhost1");
  assert.equal(sanitizeHostId(""), "connector");
  assert.equal(sanitizeHostId("a.b_c-1"), "a.b_c-1");
});

test("client auth, connector register, snapshot and command roundtrip", async () => {
  const ctx = new FakeCtx();
  const core = new RelayCore(ctx, makeEnv());

  const client = new FakeWebSocket();
  ctx.acceptWebSocket(client, ["client"]);
  await core.attachClient(client, "wrong");
  assert.deepEqual(client.last(), { t: "auth_required", error: "access key required" });

  await core.onMessage(client, JSON.stringify({ t: "auth", token: "wrong" }));
  assert.equal(client.last().t, "error");
  assert.equal(client.last().error, "invalid_access_key");
  assert.equal(client.closed.code, 4401);

  const goodClient = new FakeWebSocket();
  ctx.acceptWebSocket(goodClient, ["client"]);
  await core.attachClient(goodClient, "secret");
  assert.deepEqual(goodClient.last(), { t: "hosts", hosts: [] });

  const agent = new FakeWebSocket();
  ctx.acceptWebSocket(agent, ["agent"]);
  core.attachAgent(agent);
  await core.onMessage(agent, JSON.stringify({ t: "register", hostId: "vps-1", name: "Test VPS", token: "bad" }));
  assert.equal(agent.last().error, "invalid_relay_token");
  assert.equal(agent.closed.code, 4401);

  const connector = new FakeWebSocket();
  ctx.acceptWebSocket(connector, ["agent"]);
  core.attachAgent(connector);
  await core.onMessage(connector, JSON.stringify({ t: "register", hostId: "vps-1", name: "Test VPS", token: "secret" }));
  assert.equal(connector.sent[0].t, "registered");
  assert.equal(connector.sent[0].hostId, "vps-1");
  assert.equal(connector.sent[1].requestId, "__snapshot__");
  assert.equal(connector.sent[1].action, "snapshot");

  const hostsMsg = goodClient.sent.find((m) => m.t === "hosts" && m.hosts.length === 1);
  assert.equal(hostsMsg.hosts[0].hostId, "vps-1");
  assert.equal(hostsMsg.hosts[0].online, true);

  await core.onMessage(connector, JSON.stringify({ t: "status", hostId: "vps-1", snapshot: { agents: [{ name: "claude-a" }], panes: [] } }));
  const status = goodClient.sent.find((m) => m.t === "status");
  assert.equal(status.hostId, "vps-1");
  assert.equal(status.snapshot.agents[0].name, "claude-a");

  // subscribe filters statuses
  const otherClient = new FakeWebSocket();
  ctx.acceptWebSocket(otherClient, ["client"]);
  await core.attachClient(otherClient, "secret");
  await core.onMessage(otherClient, JSON.stringify({ t: "subscribe", hostId: "other-host" }));
  otherClient.take();
  await core.onMessage(connector, JSON.stringify({ t: "status", hostId: "vps-1", snapshot: { agents: [], panes: [] } }));
  assert.equal(otherClient.sent.filter((m) => m.t === "status").length, 0);

  // command forwarded and response routed to requesting client
  await core.onMessage(goodClient, JSON.stringify({ t: "command", hostId: "vps-1", requestId: "req-1", action: "prompt", agent: "claude-a", text: "hi" }));
  const forward = connector.sent.find((m) => m.t === "command" && m.requestId === "req-1");
  assert.equal(forward.action, "prompt");
  assert.equal(forward.text, "hi");
  await core.onMessage(connector, JSON.stringify({ t: "response", requestId: "req-1", ok: true, result: { ok: true } }));
  const response = goodClient.sent.find((m) => m.t === "response" && m.requestId === "req-1");
  assert.equal(response.ok, true);
  assert.equal(response.hostId, "vps-1");

  // snapshot command response updates host snapshot and broadcasts
  await core.onMessage(connector, JSON.stringify({ t: "response", requestId: "__snapshot__", ok: true, result: { agents: [{ name: "codex-b" }], panes: [] } }));
  const latestStatus = goodClient.sent.filter((m) => m.t === "status").pop();
  assert.equal(latestStatus.snapshot.agents[0].name, "codex-b");

  // offline command responds host_offline
  await core.onMessage(goodClient, JSON.stringify({ t: "command", hostId: "missing", requestId: "req-off", action: "snapshot" }));
  const off = goodClient.sent.find((m) => m.requestId === "req-off");
  assert.equal(off.ok, false);
  assert.equal(off.error, "host_offline");

  // connector close marks host offline and fails pending requests
  await core.onMessage(goodClient, JSON.stringify({ t: "command", hostId: "vps-1", requestId: "req-wait", action: "prompt", text: "wait" }));
  ctx.remove(connector);
  await core.onClose(connector);
  const failed = goodClient.sent.find((m) => m.requestId === "req-wait");
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "host_offline");
  const hostsAfter = goodClient.sent.filter((m) => m.t === "hosts").pop();
  assert.equal(hostsAfter.hosts[0].online, false);
});

test("reconnecting connector replaces the old socket", async () => {
  const ctx = new FakeCtx();
  const core = new RelayCore(ctx, makeEnv(""));
  const oldConnector = new FakeWebSocket();
  ctx.acceptWebSocket(oldConnector, ["agent"]);
  core.attachAgent(oldConnector);
  await core.onMessage(oldConnector, JSON.stringify({ t: "register", hostId: "same", name: "Old" }));

  const newConnector = new FakeWebSocket();
  ctx.acceptWebSocket(newConnector, ["agent"]);
  core.attachAgent(newConnector);
  await core.onMessage(newConnector, JSON.stringify({ t: "register", hostId: "same", name: "New" }));
  assert.equal(oldConnector.closed.code, 4000);
  assert.equal(newConnector.sent[0].t, "registered");

  ctx.remove(oldConnector);
  await core.onClose(oldConnector);
  const hosts = await core.hostSummaries();
  assert.equal(hosts.find((h) => h.hostId === "same").online, true);
  assert.equal(hosts.find((h) => h.hostId === "same").name, "New");
});

test("DO fetch serves healthz, hosts and rejects unknown upgrade", async () => {
  const ctx = new FakeCtx();
  const core = new RelayCore(ctx, makeEnv());
  const health = await handleDoFetch(core, new Request("https://relay.test/healthz"));
  const body = await health.json();
  assert.equal(body.ok, true);
  assert.equal(body.edition, "ons-relay");
  assert.equal(body.runtime, "cloudflare");
  assert.equal(body.protocol, 2);

  const hosts = await handleDoFetch(core, new Request("https://relay.test/api/hosts"));
  assert.deepEqual(await hosts.json(), { ok: true, hosts: [] });

  const missing = await handleDoFetch(core, new Request("https://relay.test/nope"));
  assert.equal(missing.status, 404);
});
