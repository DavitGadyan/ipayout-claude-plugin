// The plugin's own files as Claude Code loads them: manifests, skill/agent frontmatter, hook and MCP configuration,
// and every tool or file a skill names. These break silently in Claude Code (a skill whose frontmatter does not parse
// is skipped), so they are checked here on every push — next to `claude plugin validate --strict` in CI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { frontmatter } from "./frontmatter.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(ROOT, "..", "..");
const read = (...p) => readFileSync(join(ROOT, ...p), "utf8");
const json = (...p) => JSON.parse(read(...p));
const skills = readdirSync(join(ROOT, "skills")).filter((d) => existsSync(join(ROOT, "skills", d, "SKILL.md")));
const agents = readdirSync(join(ROOT, "agents")).filter((f) => f.endsWith(".md"));
const docs = () => [...skills.map((d) => [`skills/${d}/SKILL.md`, read("skills", d, "SKILL.md")]), ...agents.map((f) => [`agents/${f}`, read("agents", f)]), ["reference/CONVENTIONS.md", read("reference", "CONVENTIONS.md")]];

test("frontmatter checker catches what YAML rejects", () => {
  assert.throws(() => frontmatter("---\nname: x\ndescription: a (required: b)\n---\n", "f"), /": " inside/);
  assert.throws(() => frontmatter("---\nname: x\ndescription: \"open\n---\n", "f"), /unclosed/);
  assert.throws(() => frontmatter("---\nname: x\ndescription: see #1 now\n---\n", "f"), /comment/);
  assert.deepEqual(frontmatter("---\nname: x\ndescription: \"a: b\"\nargument-hint: \"[id]\"\n---\n", "f"), { name: "x", description: "a: b", "argument-hint": "[id]" });
});

test("every skill: frontmatter parses, name = folder, description within the limits", () => {
  for (const d of skills) {
    const f = frontmatter(read("skills", d, "SKILL.md"), `skills/${d}/SKILL.md`);
    assert.equal(f.name, d, `skills/${d}: name must equal the folder`);
    assert.ok(f.description && f.description.length <= 1024, `skills/${d}: description 1–1024 characters (is ${f.description?.length})`);
    assert.ok(!/claude|anthropic/i.test(f.name), `skills/${d}: reserved word in name`);
    assert.ok(read("skills", d, "SKILL.md").split("\n").length < 500, `skills/${d}: keep SKILL.md under 500 lines`);
  }
});

test("every agent: frontmatter parses, follows the session's model, limited tools", () => {
  for (const file of agents) {
    const f = frontmatter(read("agents", file), `agents/${file}`);
    assert.equal(f.name, basename(file, ".md"));
    assert.ok(f.description && f.description.length <= 1024);
    assert.ok(!f.model || f.model === "inherit", `agents/${file}: no fixed model — use inherit (the user's model and provider)`);
    assert.ok(f.tools, `agents/${file}: list the tools it may use (read-only agents)`);
  }
});

test("no hardcoded Claude model IDs anywhere in the plugin", () => {
  const files = [];
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { if (e.name === "node_modules" || e.name.startsWith(".git")) continue; const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(mjs|js|json|md)$/.test(e.name)) files.push(p); } };
  walk(ROOT);
  for (const p of files) {
    if (p.includes(`${join("tests", "")}`) || p.includes(join("evals", "results"))) continue;
    assert.doesNotMatch(readFileSync(p, "utf8"), /claude-(opus|sonnet|haiku|fable)-\d|claude-3[-.]/i, `${p}: model IDs belong to the user's settings, not the plugin`);
  }
});

test("plugin.json, marketplace.json: parse, one version, metadata the directory expects", () => {
  const pj = json(".claude-plugin", "plugin.json");
  assert.equal(pj.name, "ipayout");
  assert.match(pj.version, /^\d+\.\d+\.\d+$/);
  for (const k of ["description", "author", "homepage", "repository", "license"]) assert.ok(pj[k], `plugin.json: ${k}`);
  assert.ok(existsSync(join(ROOT, pj.icon)), "plugin.json icon exists");
  for (const [key, o] of Object.entries(pj.userConfig || {})) {
    assert.ok(o.type && o.title && o.description, `userConfig.${key}: type, title, description`);
    assert.ok(!/token|secret|password|pat\b/i.test(key) || o.sensitive, `userConfig.${key}: secrets must be sensitive`);
  }
  const mp = JSON.parse(readFileSync(join(REPO, ".claude-plugin", "marketplace.json"), "utf8"));
  const entry = mp.plugins.find((p) => p.name === pj.name);
  assert.ok(entry, "marketplace lists the plugin");
  assert.ok(existsSync(join(REPO, entry.source)), "marketplace source exists");
  assert.equal(entry.version, undefined, "version only in plugin.json (two places drift)");
});

test(".mcp.json and hooks.json: every ${user_config.X} is declared, every script exists, exec form with node", () => {
  const pj = json(".claude-plugin", "plugin.json");
  const declared = new Set(Object.keys(pj.userConfig || {}));
  for (const file of [".mcp.json", "hooks/hooks.json"]) {
    const text = read(file);
    for (const [, key] of text.matchAll(/\$\{user_config\.([\w-]+)\}/g)) assert.ok(declared.has(key), `${file}: user_config.${key} is not declared in plugin.json`);
    for (const [, rel] of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)) assert.ok(existsSync(join(ROOT, rel)), `${file}: ${rel} missing`);
  }
  for (const s of Object.values(json(".mcp.json").mcpServers)) assert.equal(s.command, "node");
  for (const entries of Object.values(json("hooks", "hooks.json").hooks)) {
    for (const e of entries) for (const h of e.hooks) { assert.equal(h.type, "command"); assert.equal(h.command, "node", "exec form: node is a real executable on Windows"); }
  }
});

test("skills, agents and CONVENTIONS name only files inside the plugin and factory tools that exist", async () => {
  process.env.IPAYOUT_DATA_DIR ||= mkdtempSync(join(tmpdir(), "ipayout-manifest-"));
  const { TOOLS } = await import("../scripts/factory-mcp.mjs");
  for (const [file, text] of docs()) {
    assert.doesNotMatch(text, /\$\{CLAUDE_PLUGIN_ROOT\}\/\.\./, `${file}: points outside the plugin (not in an installed copy)`);
    for (const [, rel] of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+[\w])/g)) assert.ok(existsSync(join(ROOT, rel)), `${file}: ${rel} missing`);
    for (const [, tool] of text.matchAll(/`factory`\s+`([a-z_]+)/g)) assert.ok(TOOLS[tool], `${file}: factory tool ${tool} does not exist`);
    for (const [, tool] of text.matchAll(/mcp__plugin_ipayout_factory__([a-z_]+)/g)) assert.ok(TOOLS[tool], `${file}: factory tool ${tool} does not exist`);
  }
});
