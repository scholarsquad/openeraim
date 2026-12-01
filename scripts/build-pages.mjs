#!/usr/bin/env node
// Builds a 100% static, server-free distribution of openVaim in _site/ for GitHub Pages.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const APP_DIR = path.join(ROOT, "app");
const BASE_DIR = path.join(ROOT, "base");
const SITE_OVERRIDE_DIR = path.join(APP_DIR, "site");
const STUDIO_SRC_DIR = path.join(APP_DIR, "studio");
const OUT_DIR = path.join(ROOT, "_site");

const enemyRank = require(path.join(APP_DIR, "enemy-rank.js"));

// 1. Ensure app/training-set.json is freshly built from scenarios/
console.log("Building scenarios...");
execFileSync(process.execPath, [path.join(ROOT, "scripts", "build-scenarios.mjs")], {
  cwd: ROOT,
  stdio: "inherit",
});

// 2. Clean _site/
fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, ".nojekyll"), "");

const SKIP_BASE_REL = new Set([
  "aim.__file__",
  "aim/__self__",
  "aim/studio",
  "prod-api/api/v1/public/val/aimlab/pw/items/__self__",
]);

function copyTree(srcRoot, dstRoot, { skipRel = null, skipName = null } = {}) {
  function walk(dir, relDir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (skipName && skipName(ent.name, rel)) continue;
      if (skipRel && skipRel.has(rel)) continue;
      const srcPath = path.join(dir, ent.name);
      const dstPath = path.join(dstRoot, rel);
      if (ent.isDirectory()) {
        fs.mkdirSync(dstPath, { recursive: true });
        walk(srcPath, rel);
      } else if (ent.isFile()) {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.copyFileSync(srcPath, dstPath);
      }
    }
  }
  walk(srcRoot, "");
}

console.log("Copying base/ and overlaying app/site/...");
copyTree(BASE_DIR, OUT_DIR, { skipRel: SKIP_BASE_REL });
copyTree(SITE_OVERRIDE_DIR, OUT_DIR, {
  skipName: (name) => name === "source.json",
});

// Copy pw/items/__self__ -> pw/items/index.html if present
const pwSelf = path.join(BASE_DIR, "prod-api/api/v1/public/val/aimlab/pw/items/__self__");
if (fs.existsSync(pwSelf)) {
  const pwIdx = path.join(OUT_DIR, "prod-api/api/v1/public/val/aimlab/pw/items/index.html");
  fs.mkdirSync(path.dirname(pwIdx), { recursive: true });
  fs.copyFileSync(pwSelf, pwIdx);
}

// Static JSON responses for endpoints that may be requested via fetch or XHR
for (const [rel, data] of [
  ["prod-api/api/v1/public/val/aimlab/polls", { code: "00000", data: { running: [], ended: [] }, msg: "", local: true }],
  ["api/local/account", { success: true, user: null, scoreSync: null }],
]) {
  const p = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data));
}

// 3. Removed scripts & styles (served empty)
const REMOVED_SCRIPTS = [
  "_assets/r20261021-1/js/account.js",
  "_assets/r20261021-1/js/performance-access.js",
  "_assets/r20261021-1/js/performance-diagnostics-ui.mjs",
  "_assets/r20261021-1/js/diagnostic-delivery.mjs",
];
const REMOVED_STYLES = [
  "_assets/r20261021-1/css/account.css",
];
for (const rel of [...REMOVED_SCRIPTS, ...REMOVED_STYLES]) {
  const p = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "");
}

// 4. Patch OkAdunfX.js (shooting error graph hook) and index.uPZ7wDgX.js (Vue Router base path)
const SHOT_LOOP_FROM = 'xe.kind==="shot"&&(Kt.push(xe.tick*ve)';
const SHOT_LOOP_TO = 'xe.kind==="shot"&&(window.__aimShot?.(xe),Kt.push(xe.tick*ve)';
for (const rel of ["next/js/OkAdunfX.js", "_assets/r20261021-1/next/js/OkAdunfX.js"]) {
  const p = path.join(OUT_DIR, rel);
  if (fs.existsSync(p)) {
    const src = fs.readFileSync(p, "utf-8");
    if (!src.includes(SHOT_LOOP_FROM)) {
      console.warn(`WARNING: SHOT_LOOP_FROM not found in ${rel}`);
    } else {
      fs.writeFileSync(p, src.replace(SHOT_LOOP_FROM, SHOT_LOOP_TO));
    }
  }
}

for (const rel of ["next/js/index.uPZ7wDgX.js", "_assets/r20261021-1/next/js/index.uPZ7wDgX.js"]) {
  const p = path.join(OUT_DIR, rel);
  if (fs.existsSync(p)) {
    const src = fs.readFileSync(p, "utf-8");
    const patched = src.replace(
      "history:m_e()",
      'history:m_e(window.__AIM_BASE__?window.__AIM_BASE__.replace(/\\/$/,""):void 0)'
    );
    if (patched === src) console.warn(`WARNING: history:m_e() not found in ${rel}`);
    fs.writeFileSync(p, patched);
  }
}

// 5. Generate language packs _site/_aim_lang/<code>.js
const LANG_CODES = ["en", "ko", "ja", "zh"];
const LANG_DIR = path.join(APP_DIR, "i18n");
const LANG_RUNTIME = fs.readFileSync(path.join(LANG_DIR, "runtime.js"), "utf-8");
fs.mkdirSync(path.join(OUT_DIR, "_aim_lang"), { recursive: true });
for (const code of LANG_CODES) {
  if (code === "en") continue;
  let strings = {};
  try {
    strings = JSON.parse(fs.readFileSync(path.join(LANG_DIR, `${code}.json`), "utf-8"));
  } catch (err) {
    console.warn(`LANGUAGE ${code}: ${err.message}`);
  }
  const pack = JSON.stringify({ code, strings }).replace(/</g, "\\u003c");
  fs.writeFileSync(
    path.join(OUT_DIR, "_aim_lang", `${code}.js`),
    `window.__aimLangPack = ${pack};\n${LANG_RUNTIME}`
  );
}

const LANG_HEAD = `<script>(() => { let c = "en"; try { c = localStorage.getItem("aim-ui-lang") || "en"; } catch {}
if (c !== "en" && ${JSON.stringify(LANG_CODES)}.includes(c)) document.documentElement.lang = c === "zh" ? "zh-CN" : c;
if (c !== "en" && ${JSON.stringify(LANG_CODES)}.includes(c)) document.write('<script src="../_aim_lang/' + c + '.js"><\\/script>');
else window.__aimLang = { ready: true, code: "en", t: s => s, protect() {} }; })();</script>`;

// 6. Merge training-set.json into workshop list, write scenes, and build aim-rank-meta.json
console.log("Merging training-set.json and building rank metadata...");
const trainingSet = JSON.parse(fs.readFileSync(path.join(APP_DIR, "training-set.json"), "utf-8"));
const workshopPath = path.join(OUT_DIR, "prod-api/api/v1/public/val/aimlab/workshop");
const workshopList = JSON.parse(fs.readFileSync(workshopPath, "utf-8"));
const seenCodes = new Set();
workshopList.data = [...(workshopList.data || []), ...(trainingSet.items || [])].filter(
  (item) => item && item.shareCode && !seenCodes.has(item.shareCode) && seenCodes.add(item.shareCode)
);
fs.writeFileSync(workshopPath, JSON.stringify(workshopList));

const scenesDir = path.join(OUT_DIR, "prod-api/api/v1/public/val/aimlab/scenes");
fs.mkdirSync(scenesDir, { recursive: true });

const rankMeta = {};
const itemTypeByCode = new Map((trainingSet.items || []).map((i) => [i.shareCode, i.type]));

// Shipped scenes from base/
for (const name of fs.readdirSync(scenesDir)) {
  const full = path.join(scenesDir, name);
  if (!fs.statSync(full).isFile()) continue;
  try {
    const j = JSON.parse(fs.readFileSync(full, "utf-8"));
    const scene = j && j.data ? j.data : j;
    if (scene) {
      const info = enemyRank.info(scene);
      rankMeta[name] = {
        ...info,
        ...(info.eligible ? { healFrom: enemyRank.healFrom(scene, itemTypeByCode.get(name)) } : {}),
      };
    }
  } catch {}
}

// Bundled scenarios from training-set.json
for (const [code, scene] of Object.entries(trainingSet.scenes || {})) {
  fs.writeFileSync(
    path.join(scenesDir, code),
    JSON.stringify({ code: "00000", data: scene, msg: "", local: true })
  );
  const info = enemyRank.info(scene);
  rankMeta[code] = {
    ...info,
    ...(scene.aimShuffle ? { isNew: true } : {}),
    renamable: true,
    ...(info.eligible ? { healFrom: enemyRank.healFrom(scene, itemTypeByCode.get(code)) } : {}),
    type: itemTypeByCode.get(code) || "basic",
  };
}
fs.writeFileSync(path.join(OUT_DIR, "aim-rank-meta.json"), JSON.stringify(rankMeta));

// 7. Copy app/studio/ -> _site/studio/
console.log("Copying studio/...");
copyTree(STUDIO_SRC_DIR, path.join(OUT_DIR, "studio"), {
  skipName: (name) => name.startsWith("__test-"),
});

// Rewrite navigation calls in _site/studio/studio.js
{
  const studioJsPath = path.join(OUT_DIR, "studio/studio.js");
  let s = fs.readFileSync(studioJsPath, "utf-8");
  s = s
    .replace(/location\.assign\("\/aim"\)/g, 'location.assign(window.__aimUrl("/aim/"))')
    .replace(/location\.assign\(`\/aim#studio-play=\$\{code\}`\)/g, 'location.assign(window.__aimUrl(`/aim/#studio-play=${code}`))')
    .replace(/location\.assign\(`\/aim#studio-record=\$\{code\}`\)/g, 'location.assign(window.__aimUrl(`/aim/#studio-record=${code}`))')
    .replace(/`background-image:url\(\/aim-maps\/\$\{d\.place\}\.cover\.webp\)`/g, '`background-image:url(${window.__aimUrl(`/aim-maps/${d.place}.cover.webp`)})`');
  fs.writeFileSync(studioJsPath, s);
}

// 8. Build aim-theme.css, aim-startup.js, aim-ui.js, aim-web-shim.js
const HIDE_CSS = `
  .aim-ad-dock, .aim-ad-label, .aim-result-ad, .al-wk-ad-card, .map-ad-anchor,
  body > iframe.map-ad-unit, body > iframe.aim-ad-direct-banner,
  aside.aim-game-credit, details.contact-credit { display: none !important; }
`;
const readApp = (name) => fs.readFileSync(path.join(APP_DIR, name), "utf-8");
const themeCss = [HIDE_CSS, readApp("ui.css"), readApp("theme-esports.css"), readApp("offline.css")]
  .join("\n")
  .replace(/url\(\s*(['"]?)\/(?!\/)/g, "url($1");
fs.writeFileSync(path.join(OUT_DIR, "aim-theme.css"), themeCss);

// Startup screen (subpath-aware)
{
  let startup = readApp("startup-screen.js");
  startup = startup
    .replace(
      "const onLobby = /^\\/aim\\/?$/.test(location.pathname);",
      'const __relPath = window.__aimRelPath ? window.__aimRelPath() : location.pathname;\n  const onLobby = /^\\/aim\\/?$/.test(__relPath);'
    )
    .replace(
      'const onCreator = location.pathname.startsWith("/studio/");',
      'const onCreator = __relPath.startsWith("/studio/");'
    )
    .replace(
      "u.origin === location.origin && /^\\/(studio(\\/|$)|aim\\/studio(\\/|$))/.test(u.pathname)",
      "u.origin === location.origin && /^\\/(studio(\\/|$)|aim\\/studio(\\/|$))/.test(window.__aimRelPath ? new URL(url, location.href).pathname.replace(window.__AIM_BASE__ || '/', '/') : u.pathname)"
    )
    .replace(
      /const (cover|art|face) = \(([ma])\) => `(\/local\/loading\/[^`]+)`;/g,
      "const $1 = ($2) => (window.__aimUrl ? window.__aimUrl(`$3`) : `$3`);"
    );
  fs.writeFileSync(path.join(OUT_DIR, "aim-startup.js"), startup);
}

const iconIco = path.join(APP_DIR, "build/icon.ico");
if (fs.existsSync(iconIco)) fs.copyFileSync(iconIco, path.join(OUT_DIR, "favicon-aim.ico"));

// UI scripts bundle
const UI_SCRIPT_NAMES = [
  ["PAGE WATCH", "page-watch.js"],
  ["LANGUAGE", "language.js"],
  ["SNIPER SCOPES", "sniper-scopes.js"],
  ["FAN AUDIO", "fan-audio.js"],
  ["ADVANCED TRACERS", "advanced-tracers.js"],
  ["LOCAL CUSTOMIZATION", "local-customization.js"],
  ["HIT SOUND", "hit-sound.js"],
  ["ANGLE AIDS", "angle-aids.js"],
  ["PLAYER TOOLS", "player-tools.js"],
  ["INTERFACE MODE", "interface-mode.js"],
  ["FRAME METER", "frame-meter.js"],
  ["VIDEO SETTINGS", "video-settings.js"],
  ["LOBBY BAR", "lobby-bar.js"],
  ["COLLECTION", "collection.js"],
  ["TARGET WORKSHOP", "target-workshop.js"],
  ["ENEMY RANK CARDS", "enemy-rank-cards.js"],
  ["AGENT PICKER", "agent-picker.js"],
  ["SCOPE ZOOM SETTING", "scope-zoom-setting.js"],
  ["STUDIO LAUNCH", "studio-launch.js"],
  ["SHOT GRAPH", "shooting-error.js"],
  ["BRAND NAME", "brand-name.js"],
];

const uiBundle = UI_SCRIPT_NAMES.map(([name, file]) => {
  let src = readApp(file);
  src = src.replace(/import\(\s*(['"])\/(?!\/)([^'"]+)\1\s*\)/g, (_, q, p) => `import(window.__aimUrl(${q}/${p}${q}))`);
  src = src.replace(/location\.assign\(\s*(['"`])\/(?!\/)([^'"`]+)\1\s*\)/g, (_, q, p) => `location.assign(window.__aimUrl(${q}/${p}${q}))`);
  return `try {\n${src}\n} catch (err) { console.error(${JSON.stringify(name)} + ":", err); }`;
}).join("\n\n");
fs.writeFileSync(path.join(OUT_DIR, "aim-ui.js"), uiBundle);

fs.copyFileSync(path.join(ROOT, "scripts/aim-web-shim.js"), path.join(OUT_DIR, "aim-web-shim.js"));

// 9. Worker fetch shim for _site/local/worker-game-entry.mjs
fs.writeFileSync(
  path.join(OUT_DIR, "local/worker-fetch-shim.mjs"),
  `const BASE_PATH = new URL("../", import.meta.url).pathname;
function toSiteUrl(input) {
  if (typeof input !== "string" || !input) return input;
  if (input.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(input)) {
    try {
      const u = new URL(input);
      if (u.origin === location.origin && BASE_PATH !== "/" && !u.pathname.startsWith(BASE_PATH)) {
        u.pathname = BASE_PATH + u.pathname.replace(/^\\/+/, "");
        return u.toString();
      }
    } catch {}
    return input;
  }
  if (input.startsWith("/") && BASE_PATH !== "/" && !input.startsWith(BASE_PATH)) {
    return BASE_PATH + input.slice(1);
  }
  return input;
}
const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = function (input, init) {
  if (typeof input === "string") return nativeFetch(toSiteUrl(input), init);
  if (input instanceof Request) {
    const rw = toSiteUrl(input.url);
    if (rw !== input.url) return nativeFetch(new Request(rw, input), init);
  }
  return nativeFetch(input, init);
};
`
);
{
  const workerEntry = path.join(OUT_DIR, "local/worker-game-entry.mjs");
  const orig = fs.readFileSync(workerEntry, "utf-8");
  fs.writeFileSync(workerEntry, `import './worker-fetch-shim.mjs';\n${orig}`);
}

// 10. Rewrite root-relative ES imports and CSS url(/...) across _site/ to relative paths
console.log("Rewriting root-relative imports and CSS URLs to relative paths...");
const SKIP_REWRITE = new Set(["aim-web-shim.js", "aim-ui.js", "aim-startup.js", "aim-theme.css", "local/worker-fetch-shim.mjs"]);

function relToRoot(fileRel) {
  const dir = path.posix.dirname(fileRel);
  if (dir === "." || dir === "") return "./";
  return "../".repeat(dir.split("/").length);
}

function rewriteStaticUrls(dir, relDir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      rewriteStaticUrls(full, rel);
      continue;
    }
    if (!ent.isFile() || SKIP_REWRITE.has(rel)) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (ext !== ".js" && ext !== ".mjs" && ext !== ".css") continue;
    const prefix = relToRoot(rel);
    const orig = fs.readFileSync(full, "utf-8");
    let next = orig;
    if (ext === ".css") {
      next = orig.replace(/url\(\s*(['"]?)\/(?!\/)/g, `url($1${prefix}`);
    } else {
      // Rewrite static `from '/...'`, `import '/...'`, and `import('/...')`
      next = orig
        .replace(/(\bfrom\s*)(['"])\/(?!\/)/g, `$1$2${prefix}`)
        .replace(/(\bimport\s*)(['"])\/(?!\/)/g, `$1$2${prefix}`)
        .replace(/(\bimport\s*\(\s*)(['"])\/(?!\/)/g, `$1$2${prefix}`);
    }
    if (next !== orig) fs.writeFileSync(full, next);
  }
}
rewriteStaticUrls(OUT_DIR, "");

// 11. Build _site/aim/index.html, _site/studio/index.html, _site/aim/studio/index.html, _site/index.html, _site/404.html
console.log("Generating HTML entrypoints...");
{
  let aimHtml = fs.readFileSync(path.join(BASE_DIR, "aim/__self__"), "utf-8");
  // Rewrite root-relative src/href in <head> to ../
  aimHtml = aimHtml.replace(/(src|href)=(['"])\/(?!\/)/g, "$1=$2../");
  aimHtml = aimHtml.replace(
    /<head[^>]*>/i,
    (m) => `${m}\n  <script src="../aim-web-shim.js"></script>\n  ${LANG_HEAD}`
  );
  aimHtml = aimHtml.replace(
    /<\/head>/i,
    (m) => `  <link rel="stylesheet" href="../aim-theme.css">\n${m}`
  );
  aimHtml = aimHtml.replace(
    /<\/body>/i,
    (m) => `  <script src="../aim-startup.js"></script>\n  <script src="../aim-ui.js"></script>\n${m}`
  );
  fs.mkdirSync(path.join(OUT_DIR, "aim"), { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "aim/index.html"), aimHtml);
}

{
  let studioHtml = fs.readFileSync(path.join(STUDIO_SRC_DIR, "index.html"), "utf-8");
  studioHtml = studioHtml.replace(/(src|href)=(['"])\/(?!\/)/g, "$1=$2../");
  studioHtml = studioHtml.replace(
    /<head[^>]*>/i,
    (m) => `${m}\n<script src="../aim-web-shim.js"></script>\n${LANG_HEAD}`
  );
  studioHtml = studioHtml.replace(
    /<\/body>/i,
    (m) => `<script src="../aim-startup.js"></script>\n${m}`
  );
  fs.writeFileSync(path.join(OUT_DIR, "studio/index.html"), studioHtml);
}

fs.mkdirSync(path.join(OUT_DIR, "aim/studio"), { recursive: true });
fs.writeFileSync(
  path.join(OUT_DIR, "aim/studio/index.html"),
  `<!doctype html><meta charset="utf-8"><title>Redirecting…</title><script>location.replace("../../studio/" + location.search + location.hash);</script><meta http-equiv="refresh" content="0;url=../../studio/">`
);

fs.writeFileSync(
  path.join(OUT_DIR, "index.html"),
  `<!doctype html><meta charset="utf-8"><title>openVaim</title><style>html,body{background:#07090d;margin:0}</style><script>location.replace("./aim/" + location.search + location.hash);</script><meta http-equiv="refresh" content="0;url=./aim/">`
);

fs.writeFileSync(
  path.join(OUT_DIR, "404.html"),
  `<!doctype html><meta charset="utf-8"><title>openVaim</title><style>html,body{background:#07090d;color:#d6d9df;font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;height:100%;margin:0}a{color:#ff4655}</style><div>Redirecting to <a id="go" href="./aim/">openVaim</a>…</div><script>const p=location.pathname;const m=p.match(/^(.*?)\\/(aim|studio)(\\/.*)?$/);if(m){location.replace(m[1]+"/"+m[2]+"/"+location.search+location.hash);}</script>`
);

console.log("Static GitHub Pages build complete in _site/");
