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

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export class PartyDirectory {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/upsert") {
      const item = await request.json();
      const map = (await this.state.storage.get("parties")) || {};
      const codes = (await this.state.storage.get("codes")) || {};
      codes[String(item.partyCode || "").toUpperCase()] = item.partyId;
      if (item.visibility === "public" && !item.locked) {
        map[item.partyId] = { ...item, updatedAt: Date.now() };
      } else {
        delete map[item.partyId];
      }
      await this.state.storage.put("parties", map);
      await this.state.storage.put("codes", codes);
      return json({ ok: true });
    }

    if (request.method === "GET" && url.pathname === "/list") {
      const map = (await this.state.storage.get("parties")) || {};
      const cutoff = Date.now() - 90000;
      const list = Object.values(map)
        .filter((p) => (p.updatedAt || 0) >= cutoff)
        .sort((a, b) => (b.memberCount || 1) - (a.memberCount || 1))
        .slice(0, 100);
      return json({ ok: true, parties: list });
    }

    if (request.method === "GET" && url.pathname === "/lookup") {
      const code = (url.searchParams.get("code") || "").trim().toUpperCase();
      const codes = (await this.state.storage.get("codes")) || {};
      const partyId = codes[code];
      if (!partyId) return json({ ok: false, error: "Party code not found" }, 404);
      return json({ ok: true, partyId });
    }

    return json({ ok: false, error: "Not found" }, 404);
  }
}

export class PartyHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async syncDirectory(party) {
    const dir = this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName("global"));
    await dir.fetch("https://internal/upsert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        partyId: party.partyId,
        partyCode: party.partyCode,
        title: party.title,
        hostName: party.hostName,
        visibility: party.visibility,
        locked: party.locked,
        memberCount: party.members.length
      })
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    const action = parts[3] || "";

    if (request.method === "POST" && action === "init") {
      const body = await request.json();
      const party = {
        partyId: body.partyId,
        partyCode: body.partyCode,
        title: body.title || body.name || "SyncWave Party",
        hostName: body.hostName || "Host",
        hostPeerId: body.hostPeerId || "host",
        ownerToken: body.ownerToken,
        visibility: body.visibility === "private" ? "private" : "public",
        locked: false,
        approvalRequired: Boolean(body.approvalRequired),
        inviteMethods: {
          code: body.inviteMethods?.code !== false,
          link: body.inviteMethods?.link !== false,
          qr: body.inviteMethods?.qr !== false
        },
        members: [
          {
            peerId: body.hostPeerId || "host",
            name: body.hostName || "Host",
            role: "OWNER",
            lastSeen: Date.now()
          }
        ]
      };
      await this.state.storage.put("party", party);
      await this.syncDirectory(party);
      return json({ ok: true, id: party.partyId, code: party.partyCode, ownerToken: party.ownerToken, party });
    }

    const party = await this.state.storage.get("party");
    if (!party) return json({ ok: false, error: "Party not found" }, 404);

    if (request.method === "POST" && action === "join") {
      const body = await request.json();
      const method = body.method || "code";
      if (party.locked) return json({ ok: false, error: "Party is locked" }, 403);
      if (method === "code" && !party.inviteMethods.code) {
        return json({ ok: false, error: "Code join is disabled" }, 403);
      }
      if (method === "link" && !party.inviteMethods.link) {
        return json({ ok: false, error: "Link join is disabled" }, 403);
      }
      if (method === "qr" && !party.inviteMethods.qr) {
        return json({ ok: false, error: "QR join is disabled" }, 403);
      }
      if (party.approvalRequired && body.peerId !== party.hostPeerId) {
        return json({ ok: true, status: "pending", party: null });
      }
      const existing = party.members.find((m) => m.peerId === body.peerId);
      if (existing) {
        existing.name = body.name || existing.name;
        existing.lastSeen = Date.now();
      } else {
        party.members.push({
          peerId: body.peerId,
          name: body.name || "Guest",
          role: "MEMBER",
          lastSeen: Date.now()
        });
      }
      await this.state.storage.put("party", party);
      await this.syncDirectory(party);
      const { ownerToken, ...safeParty } = party;
      return json({ ok: true, status: "joined", party: safeParty });
    }

    if (request.method === "POST" && action === "settings") {
      const body = await request.json();
      if (body.ownerToken !== party.ownerToken) {
        return json({ ok: false, error: "Unauthorized owner token" }, 403);
      }
      party.visibility = body.visibility === "private" ? "private" : "public";
      party.locked = Boolean(body.locked);
      party.approvalRequired = Boolean(body.approvalRequired);
      if (body.inviteMethods) {
        party.inviteMethods = {
          code: Boolean(body.inviteMethods.code),
          link: Boolean(body.inviteMethods.link),
          qr: Boolean(body.inviteMethods.qr)
        };
      }
      await this.state.storage.put("party", party);
      await this.syncDirectory(party);
      return json({ ok: true, party });
    }

    if (request.method === "POST" && action === "presence") {
      const body = await request.json();
      const now = Date.now();
      party.members = party.members
        .map((m) => (m.peerId === body.peerId ? { ...m, lastSeen: now } : m))
        .filter((m) => now - (m.lastSeen || now) < 60000);
      await this.state.storage.put("party", party);
      await this.syncDirectory(party);
      const { ownerToken, ...safeParty } = party;
      return json({ ok: true, party: safeParty });
    }

    if (request.method === "POST" && action === "leave") {
      const body = await request.json();
      party.members = party.members.filter((m) => m.peerId !== body.peerId);
      await this.state.storage.put("party", party);
      await this.syncDirectory(party);
      return json({ ok: true });
    }

    const { ownerToken, ...safeParty } = party;
    return json({ ok: true, party: safeParty });
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);

    try {
      if (url.pathname === "/api/health") {
        return json({
          ok: true,
          directory: Boolean(env.DIRECTORY),
          partyHub: Boolean(env.PARTY_HUB)
        });
      }

      if (request.method === "GET" && url.pathname === "/api/parties") {
        const dir = env.DIRECTORY.get(env.DIRECTORY.idFromName("global"));
        return dir.fetch("https://internal/list");
      }

      if (request.method === "GET" && url.pathname === "/api/lookup") {
        const dir = env.DIRECTORY.get(env.DIRECTORY.idFromName("global"));
        return dir.fetch(`https://internal/lookup${url.search}`);
      }

      if (request.method === "POST" && url.pathname === "/api/parties") {
        const body = await request.json();
        const partyId = crypto.randomUUID();
        const partyCode = makeCode();
        const ownerToken = crypto.randomUUID();
        const hub = env.PARTY_HUB.get(env.PARTY_HUB.idFromName(partyId));
        return hub.fetch(`https://internal/api/parties/${partyId}/init`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, partyId, partyCode, ownerToken })
        });
      }

      const parts = url.pathname.split("/").filter(Boolean);
      if (parts[0] === "api" && parts[1] === "parties" && parts[2]) {
        const hub = env.PARTY_HUB.get(env.PARTY_HUB.idFromName(parts[2]));
        return hub.fetch(request);
      }

      return json({ ok: false, error: "Route not found" }, 404);
    } catch (err) {
      return json({ ok: false, error: String(err?.message || err) }, 500);
    }
  }
};
