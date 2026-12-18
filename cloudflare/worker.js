const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS }
  });
}

function genCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      return json({ ok: true, directory: !!env.DIRECTORY, partyHub: !!env.PARTY_HUB, brand: "TechSomadhan" });
    }

    const dirId = env.DIRECTORY.idFromName("global-directory");
    const dirStub = env.DIRECTORY.get(dirId);

    if (path === "/api/parties" && request.method === "GET") {
      return dirStub.fetch("https://internal/list");
    }

    if (path === "/api/lookup" && request.method === "GET") {
      const code = (url.searchParams.get("code") || "").trim().toUpperCase();
      return dirStub.fetch(`https://internal/lookup?code=${encodeURIComponent(code)}`);
    }

    if (path === "/api/parties" && request.method === "POST") {
      const body = await request.json();
      const partyId = crypto.randomUUID();
      const partyCode = genCode();
      const ownerToken = crypto.randomUUID();
      const hubStub = env.PARTY_HUB.get(env.PARTY_HUB.idFromName(partyId));
      const payload = { ...body, partyId, partyCode, ownerToken };
      const res = await hubStub.fetch("https://internal/init", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.ok) {
        await dirStub.fetch("https://internal/upsert", {
          method: "POST",
          body: JSON.stringify(data.summary)
        });
      }
      return json(data);
    }

    const match = path.match(/^\/api\/parties\/([^\/]+)\/(preview|join|approve|settings|presence|leave)$/);
    if (match) {
      const [, partyId, action] = match;
      const hubStub = env.PARTY_HUB.get(env.PARTY_HUB.idFromName(partyId));
      const bodyText = request.method === "POST" ? await request.text() : undefined;
      const res = await hubStub.fetch(`https://internal/${action}`, {
        method: request.method,
        body: bodyText
      });
      const data = await res.json();
      if (data.summary) {
        await dirStub.fetch("https://internal/upsert", {
          method: "POST",
          body: JSON.stringify(data.summary)
        });
      }
      return json(data, res.status);
    }

    return json({ ok: false, error: "Not found" }, 404);
  }
};

export class PartyDirectory {
  constructor(state) {
    this.state = state;
  }
  async fetch(request) {
    const url = new URL(request.url);
    let list = (await this.state.storage.get("parties")) || {};
    const now = Date.now();
    for (const k of Object.keys(list)) {
      if (now - list[k].updatedAt > 90000) delete list[k];
    }
    if (url.pathname === "/upsert") {
      const item = await request.json();
      item.updatedAt = now;
      list[item.partyId] = item;
      await this.state.storage.put("parties", list);
      return json({ ok: true });
    }
    if (url.pathname === "/lookup") {
      const code = url.searchParams.get("code");
      const found = Object.values(list).find(p => p.partyCode === code);
      if (!found) return json({ ok: false, error: "Invalid or expired Party Code" }, 404);
      return json({ ok: true, partyId: found.partyId });
    }
    const publicList = Object.values(list).filter(p => p.visibility === "public").slice(0, 100);
    await this.state.storage.put("parties", list);
    return json({ ok: true, parties: publicList });
  }
}

export class PartyHub {
  constructor(state) {
    this.state = state;
  }
  summary(p) {
    return {
      partyId: p.partyId,
      partyCode: p.partyCode,
      title: p.title,
      hostName: p.hostName,
      visibility: p.visibility,
      locked: p.locked,
      approvalRequired: p.approvalRequired,
      inviteMethods: p.inviteMethods,
      memberCount: Object.keys(p.members || {}).length
    };
  }
  async fetch(request) {
    const url = new URL(request.url);
    let p = await this.state.storage.get("party");

    if (url.pathname === "/init") {
      const b = await request.json();
      p = {
        partyId: b.partyId,
        partyCode: b.partyCode,
        ownerToken: b.ownerToken,
        title: b.title || "SyncWave Party",
        hostName: b.hostName || "Host",
        hostPeerId: b.hostPeerId || "",
        visibility: b.visibility === "private" ? "private" : "public",
        locked: !!b.locked,
        approvalRequired: !!b.approvalRequired,
        inviteMethods: {
          code: b.inviteMethods?.code !== false,
          link: b.inviteMethods?.link !== false,
          qr: b.inviteMethods?.qr !== false
        },
        members: {
          [b.hostPeerId || "host"]: { name: b.hostName || "Host", role: "owner", lastSeen: Date.now() }
        },
        pending: {}
      };
      await this.state.storage.put("party", p);
      return json({ ok: true, party: p, summary: this.summary(p) });
    }

    if (!p) return json({ ok: false, error: "Party not found" }, 404);

    if (url.pathname === "/preview") {
      return json({ ok: true, preview: this.summary(p) });
    }

    const b = request.method === "POST" ? await request.json() : {};

    if (url.pathname === "/join") {
      if (p.locked) return json({ ok: false, error: "Party is locked by Host" }, 403);
      const method = b.method || "code";
      if (method === "code" && !p.inviteMethods.code) return json({ ok: false, error: "Join by Code is disabled" }, 403);
      if (method === "link" && !p.inviteMethods.link) return json({ ok: false, error: "Join by Link is disabled" }, 403);
      if (method === "qr" && !p.inviteMethods.qr) return json({ ok: false, error: "Join by QR is disabled" }, 403);

      const peerId = b.peerId || crypto.randomUUID();
      if (p.approvalRequired && !p.members[peerId]) {
        p.pending[peerId] = { peerId, name: b.name || "Guest", requestedAt: Date.now() };
        await this.state.storage.put("party", p);
        return json({ ok: true, status: "pending", peerId });
      }
      p.members[peerId] = { name: b.name || "Guest", role: "member", lastSeen: Date.now() };
      await this.state.storage.put("party", p);
      return json({ ok: true, status: "joined", party: p, summary: this.summary(p) });
    }

    if (url.pathname === "/approve") {
      if (b.ownerToken !== p.ownerToken) return json({ ok: false, error: "Unauthorized" }, 401);
      const target = p.pending[b.peerId];
      if (target) {
        delete p.pending[b.peerId];
        if (b.approve) p.members[b.peerId] = { name: target.name, role: "member", lastSeen: Date.now() };
      }
      await this.state.storage.put("party", p);
      return json({ ok: true, party: p, summary: this.summary(p) });
    }

    if (url.pathname === "/settings") {
      if (b.ownerToken !== p.ownerToken) return json({ ok: false, error: "Unauthorized" }, 401);
      if (b.visibility) p.visibility = b.visibility;
      if (typeof b.locked === "boolean") p.locked = b.locked;
      if (typeof b.approvalRequired === "boolean") p.approvalRequired = b.approvalRequired;
      if (b.inviteMethods) p.inviteMethods = { ...p.inviteMethods, ...b.inviteMethods };
      await this.state.storage.put("party", p);
      return json({ ok: true, party: p, summary: this.summary(p) });
    }

    if (url.pathname === "/presence") {
      if (b.peerId && p.members[b.peerId]) p.members[b.peerId].lastSeen = Date.now();
      await this.state.storage.put("party", p);
      return json({ ok: true, party: p, summary: this.summary(p) });
    }

    if (url.pathname === "/leave") {
      if (b.peerId) delete p.members[b.peerId];
      await this.state.storage.put("party", p);
      return json({ ok: true, summary: this.summary(p) });
    }

    return json({ ok: false, error: "Invalid action" }, 400);
  }
}
