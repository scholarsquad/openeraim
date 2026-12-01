// Client-side shim for running openVaim on static hosting (GitHub Pages) with no server.
// Loaded first in <head> on /aim/ and /studio/ before any game or UI scripts.
(() => {
  if (window.__aimWebShim) return;
  window.__aimWebShim = true;

  // Compute the site root path from this script's own URL (e.g. "/open-aim/" or "/").
  let BASE_PATH = "/";
  try {
    const src = document.currentScript && document.currentScript.src;
    if (src) BASE_PATH = new URL(src, location.href).pathname.replace(/aim-web-shim\.js(?:\?.*)?$/, "");
  } catch {}
  if (!BASE_PATH.startsWith("/")) BASE_PATH = "/" + BASE_PATH;
  if (!BASE_PATH.endsWith("/")) BASE_PATH += "/";

  window.__AIM_BASE__ = BASE_PATH;

  function toSiteUrl(input) {
    if (typeof input !== "string" || !input) return input;
    if (input.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(input)) {
      try {
        const u = new URL(input);
        if (u.origin === location.origin && BASE_PATH !== "/" && !u.pathname.startsWith(BASE_PATH)) {
          u.pathname = BASE_PATH + u.pathname.replace(/^\/+/, "");
          return u.toString();
        }
      } catch {}
      return input;
    }
    if (input.startsWith("/")) {
      if (BASE_PATH !== "/" && !input.startsWith(BASE_PATH)) {
        return BASE_PATH + input.slice(1);
      }
      return input;
    }
    return input;
  }

  function stripBase(pathname) {
    if (BASE_PATH !== "/" && pathname.startsWith(BASE_PATH)) {
      return "/" + pathname.slice(BASE_PATH.length);
    }
    return pathname;
  }

  window.__aimUrl = toSiteUrl;
  window.__aimRelPath = () => stripBase(location.pathname);

  // New-player defaults (matching app/preload.js)
  try {
    if (localStorage.length === 0) {
      const aidsOff = { headLines: false, killOrder: false, aimLine: false, minimapBots: false };
      localStorage.setItem("al-aim-aids-v1", JSON.stringify({ easy: aidsOff, other: aidsOff }));
      localStorage.setItem("al-preaim-assist-v1", JSON.stringify({ line: false, easyLine: false, spots: false }));
    }
    if (!localStorage.getItem("ov-skin-defaults-v1")) {
      localStorage.setItem("es-melee-skin", "kuronami");
      localStorage.setItem("es-vandal-skin", "champions-vandal");
      localStorage.setItem("es-phantom-skin", "recon-phantom-red");
      localStorage.setItem("es-sheriff-skin", "arcane-sheriff");
      localStorage.setItem("ov-skin-defaults-v1", "1");
    }
  } catch {}

  // ---- LocalStorage helpers for Studio, Ranks, Renames, Hit Sound ----
  const LS_DRILLS = "ov-studio-drills-v1";
  const LS_RECORD = "ov-studio-recording-v1";
  const LS_RUNS = "ov-studio-runs-v1";
  const LS_BOTS = "ov-studio-bots-v1";
  const LS_RANKS = "ov-enemy-ranks-v1";
  const LS_NAMES = "ov-drill-names-v1";
  const LS_HITSOUND = "ov-custom-hitsound-v1";
  const RECORD_CODE = "00000000000000c0";
  const STUDIO_TYPES = new Set(["aim", "hold", "flash", "moment", "basic"]);

  const readJson = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  };
  const writeJson = (key, value) => {
    localStorage.setItem(key, JSON.stringify(value));
  };

  function nowStr() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function randomHex(bytes = 8) {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function fastHash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }

  function readStudioDrills() {
    const map = readJson(LS_DRILLS, {});
    return Object.values(map)
      .filter((e) => e && e.drill && e.item && e.scene)
      .sort((a, b) => String(b.item.updateTime).localeCompare(String(a.item.updateTime)));
  }

  function readStudioRecording() {
    const rec = readJson(LS_RECORD, null);
    return rec && rec.item && rec.scene ? rec : null;
  }

  function validTrack(t) {
    return t && Number.isFinite(t.hz) && t.hz > 0 && Number.isFinite(t.secs) && Array.isArray(t.p) && t.p.length >= 6 && t.p.length % 6 === 0 && t.p.every(Number.isFinite);
  }

  const studioApi = {
    async list() {
      return readStudioDrills().map((e) => ({
        code: e.item.shareCode,
        name: e.item.name,
        note: e.item.description || "",
        place: e.item.mapId || "range",
        type: e.item.type,
        updated: e.item.updateTime,
        bots: (e.drill.bots || []).length,
        walls: (e.drill.walls || []).length,
      }));
    },
    async get(code) {
      const clean = String(code || "").replace(/[^0-9a-f]/gi, "");
      const map = readJson(LS_DRILLS, {});
      return map[clean] ? map[clean].drill : null;
    },
    async save({ drill, doc, type, keepTime }) {
      if (!drill || typeof drill !== "object") throw new Error("Nothing to save.");
      if (!doc || doc.schemaVersion !== 2 || !doc.meta) throw new Error("The drill could not be turned into a game scene.");
      const map = readJson(LS_DRILLS, {});
      const old = drill.code && map[drill.code] ? map[drill.code] : null;
      const code = old ? old.item.shareCode : randomHex(8);
      const time = keepTime && old ? old.item.updateTime : nowStr();
      doc.meta.id = `studio-${code}`;
      const title = String(drill.name || "My drill").slice(0, 60);
      const desc = String(drill.note || "").slice(0, 300);
      const text = JSON.stringify(doc);
      const byteLen = new TextEncoder().encode(text).length;
      const par = doc.rules && doc.rules.moment && doc.rules.moment.parSeconds;
      const item = {
        createTime: old ? old.item.createTime : time,
        description: desc,
        docBytes: byteLen,
        featured: false,
        mapId: doc.environment && doc.environment.map ? doc.environment.map : null,
        name: title,
        parSeconds: par || null,
        playCount: 0,
        sceneKey: `studio-${code}`,
        shareCode: code,
        sort: 90,
        status: 1,
        type: STUDIO_TYPES.has(type) ? type : "basic",
        updateTime: time,
      };
      const scene = {
        authorNickname: "You",
        authorUid: "local",
        blockCount: (doc.blocks || []).length,
        createTime: item.createTime,
        description: desc,
        docBytes: byteLen,
        name: title,
        playCount: 0,
        sceneHash: fastHash(text),
        sceneKey: item.sceneKey,
        schemaVersion: 2,
        shareCode: code,
        updateTime: time,
        doc: text,
      };
      const saved = { ...drill, code };
      map[code] = { drill: saved, item, scene };
      writeJson(LS_DRILLS, map);
      return { code, drill: saved };
    },
    async remove(code) {
      const clean = String(code || "").replace(/[^0-9a-f]/gi, "");
      const map = readJson(LS_DRILLS, {});
      delete map[clean];
      writeJson(LS_DRILLS, map);
      return true;
    },
    async record({ doc }) {
      if (!doc || doc.schemaVersion !== 2 || !doc.meta || !doc.rules || doc.rules.studioRecord !== true) {
        throw new Error("Not a recording scene.");
      }
      doc.meta.id = `studio-${RECORD_CODE}`;
      const time = nowStr();
      const text = JSON.stringify(doc);
      const byteLen = new TextEncoder().encode(text).length;
      const name = String(doc.meta.name || "Recording").slice(0, 60);
      const item = {
        createTime: time, description: "Studio recording", docBytes: byteLen, featured: false,
        mapId: doc.environment && doc.environment.map ? doc.environment.map : null, name, parSeconds: null,
        playCount: 0, sceneKey: doc.meta.id, shareCode: RECORD_CODE, sort: 90, status: 1, type: "basic", updateTime: time,
      };
      const scene = {
        authorNickname: "You", authorUid: "local", blockCount: (doc.blocks || []).length, createTime: time,
        description: item.description, docBytes: byteLen, name, playCount: 0, sceneHash: fastHash(text),
        sceneKey: item.sceneKey, schemaVersion: 2, shareCode: RECORD_CODE, updateTime: time, doc: text,
      };
      writeJson(LS_RECORD, { item, scene });
      return { code: RECORD_CODE };
    },
    async clearRecording() {
      localStorage.removeItem(LS_RECORD);
      return true;
    },
    async runs() {
      return readJson(LS_RUNS, [])
        .filter((r) => r && r.id && validTrack(r.track))
        .sort((a, b) => String(b.created).localeCompare(String(a.created)));
    },
    async saveRun({ name, place, track }) {
      if (!validTrack(track)) throw new Error("That isn't a recorded run.");
      const list = readJson(LS_RUNS, []);
      const run = {
        id: randomHex(8),
        name: String(name || "").trim().slice(0, 40) || "My run",
        place: String(place || "range"),
        created: nowStr(),
        track: { hz: track.hz, secs: track.secs, p: track.p },
      };
      list.unshift(run);
      writeJson(LS_RUNS, list);
      return run;
    },
    async renameRun({ id, name }) {
      const list = readJson(LS_RUNS, []);
      const run = list.find((r) => r.id === id);
      if (!run) throw new Error("Run not found.");
      run.name = String(name || "").trim().slice(0, 40) || "My run";
      writeJson(LS_RUNS, list);
      return run;
    },
    async removeRun(id) {
      writeJson(LS_RUNS, readJson(LS_RUNS, []).filter((r) => r.id !== id));
      return true;
    },
    async bots() {
      return readJson(LS_BOTS, [])
        .filter((b) => b && b.id && b.bot && typeof b.bot.kind === "string")
        .sort((a, b) => String(b.created).localeCompare(String(a.created)));
    },
    async saveBot({ name, bot }) {
      if (!bot || typeof bot !== "object" || typeof bot.kind !== "string") throw new Error("That isn't a bot.");
      const list = readJson(LS_BOTS, []);
      const saved = {
        id: randomHex(8),
        name: String(name || "").trim().slice(0, 40) || "My bot",
        kind: bot.kind,
        created: nowStr(),
        bot: JSON.parse(JSON.stringify(bot)),
      };
      list.unshift(saved);
      writeJson(LS_BOTS, list);
      return saved;
    },
    async renameBot({ id, name }) {
      const list = readJson(LS_BOTS, []);
      const entry = list.find((b) => b.id === id);
      if (!entry) throw new Error("Bot not found.");
      entry.name = String(name || "").trim().slice(0, 40) || "My bot";
      writeJson(LS_BOTS, list);
      return entry;
    },
    async removeBot(id) {
      writeJson(LS_BOTS, readJson(LS_BOTS, []).filter((b) => b.id !== id));
      return true;
    },
  };

  const hitSoundApi = {
    pick() {
      return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".ogg,.mp3,.wav,audio/ogg,audio/mpeg,audio/wav";
        input.style.display = "none";
        let settled = false;
        const finish = (val) => {
          if (settled) return;
          settled = true;
          input.remove();
          resolve(val);
        };
        input.addEventListener("change", () => {
          const file = input.files && input.files[0];
          if (!file) return finish({ canceled: true });
          const ext = (file.name.match(/\.[^.]+$/) || [""])[0].toLowerCase();
          if (![".ogg", ".mp3", ".wav"].includes(ext)) return finish({ error: "Use an .ogg, .mp3 or .wav file" });
          if (file.size === 0) return finish({ error: "That file is empty" });
          if (file.size > 1024 * 1024) return finish({ error: "That file is " + (file.size / 1048576).toFixed(1) + " MB; the limit is 1 MB" });
          const reader = new FileReader();
          reader.onload = () => {
            const bytes = new Uint8Array(reader.result);
            let bin = "";
            for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
            const data = btoa(bin);
            try {
              localStorage.setItem(LS_HITSOUND, JSON.stringify({ name: file.name, data }));
            } catch {
              return finish({ error: "Browser storage is full." });
            }
            finish({ name: file.name });
          };
          reader.onerror = () => finish({ error: "Could not read file." });
          reader.readAsArrayBuffer(file);
        });
        input.addEventListener("cancel", () => finish({ canceled: true }));
        document.body.appendChild(input);
        input.click();
      });
    },
    async read() {
      return readJson(LS_HITSOUND, null);
    },
  };

  window.__aimDesktop = {
    studio: studioApi,
    hitSound: hitSoundApi,
    fullscreen() {
      const el = document.documentElement;
      if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    },
  };

  // ---- Browser port of drill-shuffle.js + enemy-rank.js ----
  const RIFLES = ["vandal", "phantom"];
  const DRILL_AGENTS = ["jett"];
  const shuffleArr = (list, rnd) => {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const seededRng = (key) => {
    let h = 2166136261;
    for (const ch of String(key)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => {
      h = (h + 0x6d2b79f5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  function shuffleScene(scene, rnd = Math.random, fixedKey = null) {
    const cfg = scene && scene.aimShuffle;
    const pick = fixedKey ? seededRng("drill-models:" + fixedKey) : rnd;
    if (!cfg || !Array.isArray(cfg.groups)) return scene;
    let doc;
    try { doc = typeof scene.doc === "string" ? JSON.parse(scene.doc) : JSON.parse(JSON.stringify(scene.doc)); } catch { return scene; }
    const byId = new Map((doc.actors || []).map((a) => [a.id, a]));
    let bag = [];
    const nextAgent = () => { if (!bag.length) bag = shuffleArr(DRILL_AGENTS, pick); return bag.pop(); };
    const crouchers = new Set(shuffleArr(cfg.groups.filter((g) => g.crouchable), rnd).slice(0, Math.max(0, cfg.crouch | 0)));
    for (const g of cfg.groups) {
      const look = g.keepLook ? null : nextAgent();
      const weapon = g.keepWeapon ? null : RIFLES[Math.floor(pick() * RIFLES.length)];
      for (const id of g.actors) {
        const a = byId.get(id);
        if (!a || !a.body) continue;
        if (look) { if (look === "phoenix") delete a.body.look; else a.body.look = look; }
        if (weapon) a.body.weapon = weapon;
        if (g.crouchable && typeof cfg.crouch === "number") {
          if (crouchers.has(g)) a.body.motion = "crouch";
          else if (a.body.motion === "crouch") delete a.body.motion;
        }
      }
    }
    const { aimShuffle, ...rest } = scene;
    const text = JSON.stringify(doc);
    return { ...rest, doc: typeof scene.doc === "string" ? text : doc, docBytes: new TextEncoder().encode(text).length };
  }

  const RANKS = [
    ["off", "Don't shoot", null, "#8b909a"],
    ["iron", "Iron", { reaction: [0.9, 1.1], error: 9, heads: false }, "#8d8d8d"],
    ["bronze", "Bronze", { reaction: [0.75, 0.9], error: 7, heads: false }, "#c08552"],
    ["silver", "Silver", { reaction: [0.6, 0.75], error: 5.5, heads: false }, "#c9d2d6"],
    ["gold", "Gold", { reaction: [0.5, 0.62], error: 4.5, heads: false }, "#e8b84a"],
    ["platinum", "Platinum", { reaction: [0.42, 0.52], error: 3.5, heads: true }, "#3fb6c8"],
    ["diamond", "Diamond", { reaction: [0.34, 0.44], error: 2.8, heads: true }, "#c07fe6"],
    ["ascendant", "Ascendant", { reaction: [0.28, 0.36], error: 2.2, heads: true }, "#3fc07a"],
    ["immortal", "Immortal", { reaction: [0.22, 0.3], error: 1.6, heads: true }, "#e0475e"],
    ["radiant", "Radiant", { reaction: [0.17, 0.23], error: 1.1, heads: true }, "#ffe08a"],
  ];
  const RANK_IDS = RANKS.map((r) => r[0]);
  const isRank = (id) => RANK_IDS.includes(id);
  const parseDoc = (scene) => (typeof scene.doc === "string" ? JSON.parse(scene.doc) : scene.doc);
  const botsInDoc = (doc) => (Array.isArray(doc && doc.actors) ? doc.actors.filter((a) => a && a.body && a.body.shape === "humanoid") : []);

  function defaultRank(doc) {
    const counts = new Map();
    for (const a of botsInDoc(doc)) for (const b of a.behaviors || []) {
      if (!b || b.kind !== "shooter") continue;
      const mid = Array.isArray(b.reaction) ? (b.reaction[0] + b.reaction[1]) / 2 : 0.5;
      const heads = b.difficulty === "hard";
      let best = null, bestD = Infinity;
      for (const [id, , r] of RANKS) {
        if (!r) continue;
        const d = Math.abs((r.reaction[0] + r.reaction[1]) / 2 - mid) + (r.heads === heads ? 0 : 0.03);
        if (d < bestD) { bestD = d; best = id; }
      }
      counts.set(best, (counts.get(best) || 0) + 1);
    }
    let pick = "off", n = 0;
    for (const [id, c] of counts) if (c > n || (c === n && RANK_IDS.indexOf(id) > RANK_IDS.indexOf(pick))) { pick = id; n = c; }
    return pick;
  }

  function makeShooter(id, old) {
    const r = RANKS.find((x) => x[0] === id)[2];
    return {
      kind: "shooter", difficulty: r.heads ? "hard" : "easy", reaction: [...r.reaction], cadence: "weapon",
      aimErrorDeg: r.error, maxRangeM: (old && old.maxRangeM) || 80, engage: (old && old.engage) || "stop",
      resumeDelay: (old && Array.isArray(old.resumeDelay) && old.resumeDelay) || [0.4, 0.8],
    };
  }

  function applyRank(doc, id) {
    const out = JSON.parse(JSON.stringify(doc));
    for (const a of botsInDoc(out)) {
      const list = a.behaviors || (a.behaviors = []);
      const at = list.findIndex((b) => b && b.kind === "shooter");
      const old = at >= 0 ? list[at] : null;
      if (at >= 0) list.splice(at, 1);
      if (id !== "off") list.splice(at >= 0 ? at : list.length, 0, makeShooter(id, old));
    }
    return out;
  }

  function rankInfo(scene, picked) {
    try {
      const doc = parseDoc(scene);
      if (!botsInDoc(doc).length) return { eligible: false };
      const made = defaultRank(doc);
      return { eligible: true, made, rank: isRank(picked) ? picked : made };
    } catch { return { eligible: false }; }
  }

  const HEAL_FROM = "immortal", HEAL_FROM_HOLD_SITE = "diamond";
  function isHoldSite(scene, type) {
    try {
      if (!/hold/i.test(scene.name || "") && type !== "hold") return false;
      const doc = parseDoc(scene);
      if (!doc.environment || !doc.environment.map || doc.environment.map === "range") return false;
      const n = scene.aimShuffle && Array.isArray(scene.aimShuffle.groups) ? scene.aimShuffle.groups.length : botsInDoc(doc).length;
      return n >= 4 && n <= 5;
    } catch { return false; }
  }
  const healFrom = (scene, type) => (isHoldSite(scene, type) ? HEAL_FROM_HOLD_SITE : HEAL_FROM);

  function rankRules(doc, id, holdSite, ownDrill = false) {
    if (id === "off" || ownDrill) return false;
    const rules = doc.rules || (doc.rules = {});
    const heal = RANK_IDS.indexOf(id) >= RANK_IDS.indexOf(holdSite ? HEAL_FROM_HOLD_SITE : HEAL_FROM);
    const before = JSON.stringify([rules.playerDeath, rules.healOnKill, rules.healAmount]);
    rules.playerDeath = "endRound";
    if (heal) rules.healOnKill = true; else delete rules.healOnKill;
    delete rules.healAmount;
    return JSON.stringify([rules.playerDeath, rules.healOnKill, rules.healAmount]) !== before;
  }

  function sceneWithRank(scene, picked, holdSite = isHoldSite(scene), ownDrill = false) {
    if (!scene) return scene;
    try {
      const doc = parseDoc(scene);
      if (!botsInDoc(doc).length) return scene;
      const made = defaultRank(doc);
      const id = isRank(picked) ? picked : made;
      const shootChanged = id !== made;
      const next = shootChanged ? applyRank(doc, id) : JSON.parse(JSON.stringify(doc));
      const rulesChanged = rankRules(next, id, holdSite, ownDrill);
      if (!shootChanged && !rulesChanged) return scene;
      const text = JSON.stringify(next);
      return {
        ...scene,
        doc: typeof scene.doc === "string" ? text : next,
        docBytes: new TextEncoder().encode(text).length,
        sceneHash: shootChanged && scene.sceneHash ? `${scene.sceneHash}-r${id}` : scene.sceneHash,
      };
    } catch { return scene; }
  }

  // ---- Cached static metadata ----
  const nativeFetch = window.fetch.bind(window);
  let rankMetaPromise = null;
  function getRankMeta() {
    if (!rankMetaPromise) {
      rankMetaPromise = nativeFetch(toSiteUrl("/aim-rank-meta.json"))
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
    }
    return rankMetaPromise;
  }

  const jsonResponse = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });

  // ---- Virtual API handler ----
  async function handleVirtualRequest(reqUrl, method = "GET") {
    const u = new URL(reqUrl, location.href);
    const path = stripBase(u.pathname);

    if (method === "POST" && path === "/prod-api/api/v1/val/aimlab/pw/items/lookup") {
      return jsonResponse({ code: "00000", data: [], msg: "" });
    }
    if (path === "/prod-api/api/v1/public/val/aimlab/polls") {
      return jsonResponse({ code: "00000", data: { running: [], ended: [] }, msg: "", local: true });
    }
    if (path.startsWith("/api/local/ranking")) {
      return jsonResponse({
        success: true,
        mapId: u.searchParams.get("mapId") || "",
        mode: u.searchParams.get("mode") || "desc",
        window: "ALL",
        since: 0,
        ranking: [],
      });
    }
    if (path === "/api/local/account") {
      return jsonResponse({ success: true, user: null, scoreSync: null });
    }
    if (/^\/prod-api\/api\/v1\/public\/val\/aimlab\/pw\/covers\/default-arena(?:-s)?\.jpg$/.test(path)) {
      return nativeFetch(toSiteUrl("/local/training-range-thumb.png"));
    }

    if (path === "/prod-api/api/v1/public/val/aimlab/workshop") {
      const res = await nativeFetch(toSiteUrl("/prod-api/api/v1/public/val/aimlab/workshop"));
      const list = await res.json();
      const rec = readStudioRecording();
      const mine = [rec, ...readStudioDrills()].filter(Boolean);
      const drillNames = readJson(LS_NAMES, {});
      const seen = new Set();
      list.data = [
        ...mine.map((e) => e.item),
        ...(list.data || []).map((i) => (drillNames[i.shareCode] ? { ...i, name: drillNames[i.shareCode] } : i)),
      ].filter((item) => item && item.shareCode && !seen.has(item.shareCode) && seen.add(item.shareCode));
      return jsonResponse(list);
    }

    if (path.startsWith("/prod-api/api/v1/public/val/aimlab/scenes/")) {
      const code = path.slice("/prod-api/api/v1/public/val/aimlab/scenes/".length);
      const rec = readStudioRecording();
      const mine = [rec, ...readStudioDrills()].filter(Boolean);
      const own = mine.find((e) => e.item.shareCode === code);
      const ranks = readJson(LS_RANKS, {});
      const drillNames = readJson(LS_NAMES, {});
      if (own) {
        const scene = shuffleScene(own.scene, Math.random, code);
        const data = sceneWithRank(scene, ranks[code], isHoldSite(own.scene, own.item.type), true);
        return jsonResponse({ code: "00000", data, msg: "", local: true });
      }
      const res = await nativeFetch(toSiteUrl(path));
      if (!res.ok) return res;
      const payload = await res.json();
      if (payload && payload.data) {
        const meta = await getRankMeta();
        const itemType = meta[code] && meta[code].type;
        let scene = payload.data;
        if (drillNames[code]) scene = { ...scene, name: drillNames[code] };
        const shuffled = shuffleScene(scene, Math.random, code);
        payload.data = sceneWithRank(shuffled, ranks[code], isHoldSite(scene, itemType), false);
      }
      return jsonResponse(payload);
    }

    if (path === "/api/local/drill-rename") {
      const code = u.searchParams.get("code") || "";
      const name = (u.searchParams.get("name") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (!/^[a-f0-9]{16}$/.test(code) || !name) return new Response(null, { status: 400 });
      const names = readJson(LS_NAMES, {});
      names[code] = name;
      writeJson(LS_NAMES, names);
      return jsonResponse({ name });
    }

    if (path === "/api/local/enemy-rank") {
      const meta = await getRankMeta();
      const ranks = readJson(LS_RANKS, {});
      const rec = readStudioRecording();
      const mine = [rec, ...readStudioDrills()].filter(Boolean);
      const set = u.searchParams.get("set");
      const code = u.searchParams.get("code") || "";
      if (set !== null) {
        if (!isRank(set) || !/^[a-z0-9-]{1,64}$/i.test(code)) return new Response(null, { status: 400 });
        const own = mine.find((e) => e.item.shareCode === code);
        const made = own ? rankInfo(own.scene).made : (meta[code] && meta[code].made) || null;
        if (made && set === made) delete ranks[code];
        else ranks[code] = set;
        writeJson(LS_RANKS, ranks);
        const out = own
          ? rankInfo(own.scene, ranks[code])
          : meta[code]
          ? { ...meta[code], rank: isRank(ranks[code]) ? ranks[code] : meta[code].made }
          : { eligible: true, rank: set };
        return jsonResponse({ [code]: out });
      }
      const out = {};
      for (const c of (u.searchParams.get("codes") || "").split(",").slice(0, 200)) {
        if (!/^[a-z0-9-]{1,64}$/i.test(c)) continue;
        const own = mine.find((e) => e.item.shareCode === c);
        if (own) {
          out[c] = rankInfo(own.scene, ranks[c]);
          if (out[c].eligible) out[c].healFrom = healFrom(own.scene, own.item.type);
        } else if (meta[c]) {
          const m = meta[c];
          out[c] = m.eligible
            ? { eligible: true, made: m.made, rank: isRank(ranks[c]) ? ranks[c] : m.made, ...(m.isNew ? { isNew: true } : {}), ...(m.renamable ? { renamable: true } : {}), ...(m.healFrom ? { healFrom: m.healFrom } : {}) }
            : { eligible: false, ...(m.renamable ? { renamable: true } : {}) };
        } else {
          out[c] = { eligible: false };
        }
      }
      return jsonResponse({
        canRename: true,
        ranks: RANKS.map(([id, name, r, color]) => ({ id, name, color, reaction: r ? r.reaction : null, heads: r ? r.heads : false })),
        cards: out,
      });
    }

    return null;
  }

  // ---- Patch fetch, XHR, Worker, Image, Audio, Script, Link ----
  window.fetch = function (input, init) {
    const rawUrl = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    const method = (init && init.method) || (input instanceof Request && input.method) || "GET";
    const resolved = new URL(toSiteUrl(rawUrl), location.href);
    if (resolved.origin === location.origin) {
      const virtual = handleVirtualRequest(resolved.href, method.toUpperCase());
      // handleVirtualRequest is async, so wrap cleanly
      return virtual.then((res) => {
        if (res) return res;
        const rewritten = toSiteUrl(rawUrl);
        if (typeof input === "string") return nativeFetch(rewritten, init);
        if (input instanceof Request && rewritten !== input.url) return nativeFetch(new Request(rewritten, input), init);
        return nativeFetch(input, init);
      });
    }
    return nativeFetch(input, init);
  };

  const nativeXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    return nativeXhrOpen.call(this, method, typeof url === "string" ? toSiteUrl(url) : url, ...rest);
  };

  const NativeWorker = window.Worker;
  window.Worker = function (scriptURL, options) {
    return new NativeWorker(typeof scriptURL === "string" ? toSiteUrl(scriptURL) : scriptURL, options);
  };
  window.Worker.prototype = NativeWorker.prototype;

  function patchUrlProp(proto, prop) {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || !desc.set) return;
    Object.defineProperty(proto, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set(val) {
        return desc.set.call(this, typeof val === "string" ? toSiteUrl(val) : val);
      },
    });
  }
  patchUrlProp(HTMLImageElement.prototype, "src");
  patchUrlProp(HTMLMediaElement.prototype, "src");
  patchUrlProp(HTMLScriptElement.prototype, "src");
  patchUrlProp(HTMLLinkElement.prototype, "href");

  const nativeSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (typeof value === "string" && (name === "src" || name === "href") && value.startsWith("/")) {
      return nativeSetAttr.call(this, name, toSiteUrl(value));
    }
    return nativeSetAttr.call(this, name, value);
  };
})();
