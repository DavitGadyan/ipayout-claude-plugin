// The first download of Microsoft's Azure DevOps server must never be cut off (6.2): Claude Code ends a server that
// does not answer within about 30 seconds, and a download cut off there left npm's folder without package.json —
// every later start then failed with ENOENT, and the plugin blamed Node.js. Also: the company defaults that ship
// with the marketplace (company.json), outside the neutral plugin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(ROOT, "..", "..");
const P = await import("../scripts/lib/prereqs.mjs");
const G = await import("../scripts/lib/guidance.mjs");
const S = await import("../scripts/lib/settings.mjs");
const fresh = (name) => mkdtempSync(join(tmpdir(), `ipayout-${name}-`));
const ready = (cache) => { const d = join(P.adoNpxDir({ env: { npm_config_cache: cache } }), "node_modules", "@azure-devops", "mcp"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "package.json"), "{}"); };

test("npx's folder for the server: npm's own name (sha512 of name@version), in npm's cache on each system", () => {
  assert.equal(P.ADO_MCP_VERSION, "2.11.1", "update the expected folder name below with the version");
  assert.equal(P.adoNpxDir({ env: { npm_config_cache: "/c" } }), join("/c", "_npx", "01eb6fb729fa0523"), "the folder users saw broken");
  assert.equal(P.npmCacheDir({ env: {}, platform: "darwin", home: "/Users/a" }), join("/Users/a", ".npm"));
  assert.equal(P.npmCacheDir({ env: { LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, platform: "win32" }), join("C:\\Users\\a\\AppData\\Local", "npm-cache"));
  assert.equal(P.npmCacheDir({ env: { npm_config_cache: "/x" }, platform: "win32" }), "/x");
});

test("a cut-off download is recognised, moved aside (never deleted), and not mistaken for a missing Node.js", () => {
  const cache = fresh("cache");
  const opts = { env: { npm_config_cache: cache } };
  assert.equal(P.adoCacheState(opts).state, "missing");
  const dir = P.adoNpxDir(opts);
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  assert.equal(P.adoCacheState(opts).state, "broken");
  const aside = P.repairAdoCache(opts);
  assert.match(aside, /01eb6fb729fa0523\.broken-\d{14}$/);
  assert.ok(existsSync(aside) && !existsSync(dir));
  assert.equal(P.adoCacheState(opts).state, "missing");
  ready(cache);
  assert.equal(P.adoCacheState(opts).state, "ready");
  assert.equal(P.repairAdoCache(opts), null, "a good copy is never touched");
  const win = String.raw`npm error code ENOENT
npm error path C:\Users\a\AppData\Local\npm-cache\_npx\01eb6fb729fa0523\package.json`;
  assert.equal(G.classifyError(win), "npm-cache-broken");
  assert.equal(G.classifyError("npm error path /Users/a/.npm/_npx/01eb6fb729fa0523/package.json\nENOENT"), "npm-cache-broken");
  assert.equal(G.classifyError("spawn npx ENOENT"), "node-missing");
  assert.match(G.guide("npm-cache-broken").claude, /setup_install/);
});

test("setup_install: a copy already downloaded is not downloaded again; one download at a time", async () => {
  const cache = fresh("cache2");
  const data = fresh("data");
  ready(cache);
  const before = process.env.npm_config_cache;
  process.env.npm_config_cache = cache;
  try {
    const r = await P.installAdoServer({ dataDir: data });
    assert.deepEqual([r.ok, r.cached], [true, true]);
    assert.equal(P.takeDownloadLock(data), true);
    assert.equal(P.takeDownloadLock(data), false, "a second download waits for the first");
    assert.equal(P.downloadRunning(data), true);
    P.releaseDownloadLock(data);
    assert.equal(P.downloadRunning(data), false);
    assert.equal(await P.waitForDownload(data, 50), true);
  } finally {
    if (before === undefined) delete process.env.npm_config_cache; else process.env.npm_config_cache = before;
  }
});

test("launcher: no copy yet → the download runs in the background and the start ends cleanly (no cut-off folder)", () => {
  const cache = fresh("cache3");
  const data = fresh("data3");
  const dir = P.adoNpxDir({ env: { npm_config_cache: cache } });
  mkdirSync(join(dir, "node_modules"), { recursive: true }); // what users had: a cut-off first download
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "ado-mcp.mjs")], {
    // offline: the background download fails at once instead of fetching the real package in a test
    env: { ...process.env, IPAYOUT_ADO_ORG: "contoso", IPAYOUT_DATA_DIR: data, npm_config_cache: cache, npm_config_offline: "true", IPAYOUT_ADO_WAIT_MS: "300", IPAYOUT_COMPANY_FILE: "none" },
    encoding: "utf8", input: "", timeout: 20_000,
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /still downloading[\s\S]*Reconnect/);
  assert.ok(!existsSync(dir), "the broken folder was moved aside before anything else");
  assert.ok(readdirSync(join(cache, "_npx")).some((d) => d.startsWith("01eb6fb729fa0523.broken-")));
  const status = JSON.parse(readFileSync(join(data, "ado-mcp.json"), "utf8"));
  assert.ok(["downloading", "downloaded", "failed"].includes(status.state), status.state);
});

// ------------------------------------------------------------------ company defaults (company.json of the marketplace)
test("company defaults: found next to the installed marketplace, used only where the user's option is empty", () => {
  const plugins = join(fresh("claude"), "plugins"); // Claude Code's layout: <config>/plugins/cache/<marketplace>/<plugin>/<version>
  const root = join(plugins, "cache", "ipayout-tools", "ipayout", "6.2.0");
  mkdirSync(root, { recursive: true });
  assert.equal(S.companyProfilePath({}, root), join(plugins, "marketplaces", "ipayout-tools", "company.json"));
  const elsewhere = join(plugins, "elsewhere");
  writeFileSync(join(plugins, "known_marketplaces.json"), JSON.stringify({ "ipayout-tools": { installLocation: elsewhere } }));
  assert.equal(S.companyProfilePath({}, root), join(elsewhere, "company.json"), "Claude Code's own record of where it keeps the marketplace");
  assert.equal(S.companyProfilePath({}, ROOT), null, "a development copy has no company defaults");
  assert.equal(S.companyProfilePath({ IPAYOUT_COMPANY_FILE: "none" }, root), null);

  const file = join(fresh("co"), "company.json");
  const data = fresh("data4");
  const env = (extra = {}) => ({ IPAYOUT_COMPANY_FILE: file, IPAYOUT_DATA_DIR: data, ...extra });
  writeFileSync(file, JSON.stringify({ organization: "https://dev.azure.com/acme/", boardProject: "Tickets Board" }));
  let s = S.loadSettings(env());
  assert.deepEqual([s.org, s.orgOption.source, s.board.project], ["acme", "company", "Tickets Board"]);
  assert.match(s.board.projectSource, /company default/);
  s = S.loadSettings(env({ IPAYOUT_ADO_ORG: "mine", IPAYOUT_BOARD_PROJECT: "My Board" }));
  assert.deepEqual([s.org, s.orgOption.source, s.board.project, s.board.projectSource], ["mine", "option", "My Board", "plugin option"], "the user's own options win");
  writeFileSync(join(data, "org.json"), JSON.stringify({ org: "named" }));
  assert.equal(S.loadSettings(env()).org, "named", "an organization the user named to Claude wins over the company default");
  writeFileSync(file, JSON.stringify({ organization: "a & calc", boardProject: "bad\"name<script>" }));
  s = S.loadSettings(env({ IPAYOUT_DATA_DIR: fresh("data5") }));
  assert.deepEqual([s.org, s.board.project], [null, null], "nothing unchecked reaches a command line or a query");
});

test("company.json: i-payout's defaults at the marketplace root — never inside the plugin", () => {
  const c = JSON.parse(readFileSync(join(REPO, "company.json"), "utf8"));
  assert.equal(S.normalizeOrg(c.organization).org, c.organization);
  assert.equal(c.boardProject, "IPSDevelopmentBoard", "tickets come from this project; the code lives in other projects");
  const profile = S.readCompanyProfile({ IPAYOUT_COMPANY_FILE: join(REPO, "company.json") });
  assert.deepEqual([profile.organization, profile.boardProject], [c.organization, c.boardProject]);
  assert.ok(!existsSync(join(ROOT, "company.json")), "the plugin stays a neutral blueprint (factory.test.mjs bans company values in it)");
});
