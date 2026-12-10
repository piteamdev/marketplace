#!/usr/bin/env node
// Marketplace validator v2 — plain Node (>=22), no dependencies, ESM.
// v2 layout: catalog.json is a manifest; entries live in three index files
// (agents/agents.json, skills/skills.json, apps/apps.json) pointing at per-slug
// definition files: agents/<slug>.md, skills/<slug>/SKILL.md, apps/<slug>.json.
// Enforced: manifest shape; index shape (schemaVersion 2 + kind); path matches
// slug and per-kind extension; sha256 contentHash; slug uniqueness per section
// and globally; changelog newest-first with changelog[0].version == version;
// LF without BOM; agent definitions with non-empty frontmatter name and body;
// icon = Lucide PascalCase | "/icons/..." (must resolve to an existing repo file) | http(s) URL;
// tools ⊆ BUILTIN_TOOLS; agent frontmatter required fields (name, description, category, version,
// updated, icon) must agree with the agents/agents.json entry; files under icons/agents/ that no
// index entry references are reported as an informational warning.
// Duplicate "updated" dates are reported as warnings, not errors.
// Usage:
//   node validate.mjs              # validate manifest, indexes and definitions
//   node validate.mjs --fix-hashes # recompute contentHash in the index files and rewrite them

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const LUCIDE_RE = /^[A-Z][A-Za-z0-9]*$/;
const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const BUILTIN_TOOLS = new Set(["read", "bash", "edit", "write", "grep", "find", "ls"]);
const REQUIRED_FM_FIELDS = ["name", "description", "category", "version", "updated", "icon"];
const referencedIcons = new Set(); // "/icons/..." values seen in index entries
const SECTIONS = [
  { key: "skills", kind: "skill", index: "skills/skills.json", pathFor: (s) => `skills/${s}/SKILL.md` },
  { key: "agents", kind: "agent", index: "agents/agents.json", pathFor: (s) => `agents/${s}.md` },
  { key: "apps", kind: "app", index: "apps/apps.json", pathFor: (s) => `apps/${s}.json` },
];

const errors = [];
const warnings = [];
function err(msg) {
  errors.push(msg);
}
function warn(msg) {
  warnings.push(msg);
}
function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
function readJson(file, label) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    err(`${label}: invalid JSON (${e.message})`);
    return null;
  }
}

// LF endings, no BOM — enforced for the manifest, index files and all definition files.
function checkEncoding(file, label) {
  const buf = readFileSync(file);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) err(`${label}: file starts with a UTF-8 BOM`);
  if (buf.includes(0x0d)) err(`${label}: file contains CR (CRLF is not allowed)`);
}

function str(v) {
  return typeof v === "string" ? v.replace(/^["']|["']$/g, "") : undefined;
}

// A quoted frontmatter value is JSON: parse it so escaped characters compare equal to the index entry.
function unyaml(v) {
  if (typeof v === "string" && v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1); // malformed quoting — compare the stripped form
    }
  }
  return v;
}

// Minimal single-line frontmatter parser for agent .md definitions (key: value lines).
function parseFrontmatter(text, label) {
  const m = /^---\r?\n([\s\S]*?)\n---\r?\n?/.exec(text);
  if (!m) {
    err(`${label}: missing frontmatter block (--- ... ---)`);
    return { fields: new Map(), body: "" };
  }
  const fields = new Map();
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i < 1) {
      err(`${label}: malformed frontmatter line ${JSON.stringify(line)}`);
      continue;
    }
    fields.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return { fields, body: text.slice(m[0].length) };
}
function parseList(v) {
  if (v === undefined) return undefined;
  const inner = str(v).replace(/^\[/, "").replace(/\]$/, "").trim();
  return inner ? inner.split(",").map((s) => s.trim()).filter(Boolean) : [];
}
function checkIcon(value, label) {
  if (LUCIDE_RE.test(value)) return; // Lucide component name (PascalCase)
  if (value.startsWith("/")) {
    if (!value.startsWith("/icons/")) err(`${label}: icon path must start with "/icons/" — got ${JSON.stringify(value)}`);
    else if (!existsSync(value.slice(1))) err(`${label}: icon ${JSON.stringify(value)} does not resolve to an existing repo file (${value.slice(1)})`);
    return; // repo-local custom icon — resolved against the repo root (leading "/" stripped)
  }
  if (/^https?:\/\//.test(value)) return; // external URL
  err(`${label}: icon must be a Lucide name (PascalCase), a "/icons/..." path, or an http(s) URL — got ${JSON.stringify(value)}`);
}

// ---------- catalog.json (v2 manifest) ----------

const MANIFEST_SECTIONS = { skills: "skills/skills.json", agents: "agents/agents.json", apps: "apps/apps.json" };

function validateManifest(catalog) {
  if (catalog.schemaVersion !== 2) err(`catalog.schemaVersion must be 2, got ${JSON.stringify(catalog.schemaVersion)}`);
  if (typeof catalog.catalogVersion !== "string" || !/^v\d+$/.test(catalog.catalogVersion))
    err(`catalog.catalogVersion must be a "v<digits>" string, got ${JSON.stringify(catalog.catalogVersion)}`);
  if (typeof catalog.updatedAt !== "string" || !ISO_TS_RE.test(catalog.updatedAt))
    err(`catalog.updatedAt must be an ISO timestamp, got ${JSON.stringify(catalog.updatedAt)}`);
  if (typeof catalog.repo !== "string" || !/^https:\/\//.test(catalog.repo))
    err(`catalog.repo must be an https URL, got ${JSON.stringify(catalog.repo)}`);
  for (const [key, expected] of Object.entries(MANIFEST_SECTIONS)) {
    if (catalog.sections?.[key] !== expected)
      err(`catalog.sections.${key} must be ${JSON.stringify(expected)}, got ${JSON.stringify(catalog.sections?.[key])}`);
  }
  const extra = Object.keys(catalog.sections ?? {}).filter((k) => !(k in MANIFEST_SECTIONS));
  for (const k of extra) err(`catalog.sections: unexpected section ${JSON.stringify(k)}`);
  for (const k of Object.keys(catalog)) {
    if (!["schemaVersion", "catalogVersion", "updatedAt", "repo", "sections"].includes(k))
      err(`catalog.json: unexpected top-level field ${JSON.stringify(k)} (v2 manifest carries no inline sections)`);
  }
}

// ---------- one index entry ----------

function validateEntry(entry, section, slugSeen, globalSeen, fixMode) {
  const where = `${section.index}[${section.key}]`;
  if (typeof entry?.slug !== "string" || !SLUG_RE.test(entry.slug)) {
    err(`${where}: entry without a valid slug: ${JSON.stringify(entry?.slug)}`);
    return;
  }
  const { slug } = entry;
  const at = `${section.key}/${slug}`;
  if (slugSeen.has(slug)) err(`${at}: duplicate slug within ${section.index}`);
  slugSeen.add(slug);
  if (globalSeen.has(slug)) err(`${at}: slug "${slug}" also used in another section`);
  globalSeen.add(slug);

  for (const field of ["name", "description", "category", "version", "path", "contentHash"]) {
    if (typeof entry[field] !== "string" || entry[field].length === 0) err(`${at}: missing or empty ${field}`);
  }
  if (section.key === "agents" && (typeof entry.updated !== "string" || !DATE_RE.test(entry.updated)))
    err(`${at}: missing or invalid updated (YYYY-MM-DD)`);
  if (entry.updated !== undefined && (typeof entry.updated !== "string" || !DATE_RE.test(entry.updated)))
    err(`${at}: invalid updated (YYYY-MM-DD), got ${JSON.stringify(entry.updated)}`);
  if (typeof entry.version === "string" && !SEMVER_RE.test(entry.version)) err(`${at}: version must be semver, got ${entry.version}`);
  if (typeof entry.contentHash === "string" && !SHA_RE.test(entry.contentHash)) err(`${at}: contentHash must be sha256 hex`);
  if (typeof entry.name === "string" && entry.name.length === 0) err(`${at}: empty name`);
  if (entry.color !== undefined && (typeof entry.color !== "string" || !COLOR_RE.test(entry.color)))
    err(`${at}: color must be a #hex string, got ${JSON.stringify(entry.color)}`);
  if (entry.emoji !== undefined && (typeof entry.emoji !== "string" || entry.emoji.length === 0)) err(`${at}: empty emoji`);
  if (entry.tagline !== undefined && (typeof entry.tagline !== "string" || entry.tagline.length === 0)) err(`${at}: empty tagline`);
  if (entry.icon !== undefined) {
    if (typeof entry.icon !== "string" || entry.icon.length === 0) err(`${at}: empty icon`);
    else checkIcon(entry.icon, at);
  }
  if (section.key === "agents" && entry.icon === undefined) err(`${at}: agents entries require an icon`);
  if (typeof entry.icon === "string" && entry.icon.startsWith("/")) referencedIcons.add(entry.icon);

  // path must match the slug and the per-kind extension exactly
  if (typeof entry.path === "string" && entry.path !== section.pathFor(slug))
    err(`${at}: path must be ${section.pathFor(slug)}, got ${JSON.stringify(entry.path)}`);

  // changelog: non-empty, newest-first by date, [0].version == entry.version
  if (!Array.isArray(entry.changelog) || entry.changelog.length === 0) {
    err(`${at}: changelog must be a non-empty array`);
  } else {
    entry.changelog.forEach((c, i) => {
      const cl = `${at}.changelog[${i}]`;
      if (typeof c?.version !== "string" || !SEMVER_RE.test(c.version)) err(`${cl}: invalid version`);
      if (typeof c?.date !== "string" || !DATE_RE.test(c.date)) err(`${cl}: invalid date (YYYY-MM-DD)`);
      if (typeof c?.notes !== "string" || c.notes.length === 0) err(`${cl}: missing or empty notes`);
    });
    if (entry.changelog[0]?.version !== entry.version) err(`${at}: changelog[0].version (${entry.changelog[0]?.version}) != version (${entry.version})`);
    for (let i = 1; i < entry.changelog.length; i++) {
      const prev = entry.changelog[i - 1]?.date;
      const cur = entry.changelog[i]?.date;
      if (typeof prev === "string" && typeof cur === "string" && cur > prev)
        err(`${at}: changelog not newest-first (${cur} after ${prev} at index ${i})`);
    }
  }

  // definition file: exists, correct hash, encoding
  if (typeof entry.path === "string" && entry.path === section.pathFor(slug)) {
    if (!existsSync(entry.path)) {
      err(`${at}: definition file missing: ${entry.path}`);
      return;
    }
    checkEncoding(entry.path, at);
    if (fixMode) {
      const actual = sha256File(entry.path);
      if (entry.contentHash !== actual) {
        entry.contentHash = actual;
        section.fixed = true;
      }
    } else if (typeof entry.contentHash === "string" && SHA_RE.test(entry.contentHash)) {
      const actual = sha256File(entry.path);
      if (entry.contentHash !== actual) err(`${at}: contentHash mismatch (expected ${entry.contentHash}, actual ${actual})`);
    }
    section.checkDefinition?.(entry, at);
  }

  // "updated" duplicates → report, not error
  if (typeof entry.updated === "string") {
    if (!section.updatedDupes.has(entry.updated)) section.updatedDupes.set(entry.updated, []);
    section.updatedDupes.get(entry.updated).push(slug);
  }
}

// ---------- per-kind definition checks ----------

function checkAgentDefinition(entry, at) {
  const text = readFileSync(entry.path, "utf8");
  const { fields, body } = parseFrontmatter(text, at);
  const name = str(fields.get("name"));
  if (!name || name.length === 0) err(`${at}: frontmatter name must be non-empty`);
  if (!body.trim()) err(`${at}: definition body must be non-empty`);
  const tools = parseList(fields.get("tools"));
  if (tools !== undefined) {
    for (const t of tools) {
      if (!BUILTIN_TOOLS.has(t)) err(`${at}: tool ${JSON.stringify(t)} is not a builtin tool (${[...BUILTIN_TOOLS].join(", ")})`);
    }
  }

  // frontmatter ⇄ index cross-check: the required fields must agree with the agents/agents.json entry
  for (const field of REQUIRED_FM_FIELDS) {
    const v = str(unyaml(fields.get(field)));
    if (v === undefined || v.length === 0) {
      if (field !== "name") err(`${at}: frontmatter ${field} is required but missing`); // an empty name is already reported above
      continue;
    }
    if (entry[field] !== v)
      err(`${at}: frontmatter ${field} (${JSON.stringify(v)}) does not match the index entry (${JSON.stringify(entry[field])})`);
  }
}

function checkSkillDefinition(entry, at) {
  const text = readFileSync(entry.path, "utf8");
  if (!text.trim()) err(`${at}: SKILL.md is empty`);
  parseFrontmatter(text, at); // structural check only — skill files stay unchanged from v1
}

function checkAppDefinition(entry, at) {
  const def = readJson(entry.path, at);
  if (!def) return;
  if (def.kind !== undefined && !"mcp treg".split(" ").includes(def.kind))
    err(`${at}: app definition kind must be "mcp" or "treg", got ${JSON.stringify(def.kind)}`);
}

const CHECKS = { agents: checkAgentDefinition, skills: checkSkillDefinition, apps: checkAppDefinition };

// ---------- orphans: definition files on disk that no index entry references ----------

function findOrphans(dir, suffix, expected, skipFile) {
  if (!existsSync(dir)) return;
  const actual = new Set();
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && p.split("\\").join("/").endsWith(suffix)) actual.add(p.split("\\").join("/"));
    }
  };
  walk(dir);
  for (const p of actual) {
    if (p === skipFile) continue;
    if (!expected.has(p)) err(`orphan definition not referenced by any index entry: ${p}`);
  }
}

// ---------- main ----------

const manifest = readJson("catalog.json", "catalog.json");
let fixMode = process.argv.includes("--fix-hashes");

if (manifest) {
  validateManifest(manifest);
  checkEncoding("catalog.json", "catalog.json");

  const globalSeen = new Set();
  const expectedPaths = new Set();
  for (const section of SECTIONS) {
    section.updatedDupes = new Map();
    section.checkDefinition = CHECKS[section.key];
    checkEncoding(section.index, section.index);
    const index = readJson(section.index, section.index);
    if (!index) continue;
    if (index.schemaVersion !== 2) err(`${section.index}.schemaVersion must be 2, got ${JSON.stringify(index.schemaVersion)}`);
    if (index.kind !== section.kind) err(`${section.index}.kind must be ${JSON.stringify(section.kind)}, got ${JSON.stringify(index.kind)}`);
    if (typeof index.updatedAt !== "string" || !ISO_TS_RE.test(index.updatedAt))
      err(`${section.index}.updatedAt must be an ISO timestamp, got ${JSON.stringify(index.updatedAt)}`);
    if (!Array.isArray(index.entries)) {
      err(`${section.index}.entries must be an array`);
      continue;
    }
    const slugSeen = new Set();
    for (const entry of index.entries) {
      validateEntry(entry, section, slugSeen, globalSeen, fixMode);
      if (typeof entry?.path === "string") expectedPaths.add(entry.path);
    }
    // duplicate "updated" report (warnings, never errors)
    const dupes = [...section.updatedDupes.entries()].filter(([, slugs]) => slugs.length > 1).sort((a, b) => b[1].length - a[1].length);
    for (const [date, slugs] of dupes) {
      const preview = slugs.slice(0, 5).join(", ") + (slugs.length > 5 ? `, +${slugs.length - 5} more` : "");
      warn(`${section.index}: "updated" ${date} shared by ${slugs.length} entries (${preview})`);
    }
    if (fixMode && section.fixed) {
      index.updatedAt = new Date().toISOString();
      writeFileSync(section.index, JSON.stringify(index, null, 2) + "\n");
    }
  }

  findOrphans("agents", ".md", expectedPaths, "agents/agents.json");
  findOrphans("skills", "/SKILL.md", expectedPaths);
  findOrphans("apps", ".json", expectedPaths, "apps/apps.json");
  findOrphans("agents", ".json", expectedPaths, "agents/agents.json"); // leftover pre-migration files

  // informational: icon files no entry references (e.g. category fallback defaults only the importer assigns)
  if (existsSync("icons/agents")) {
    for (const f of readdirSync("icons/agents").sort()) {
      const p = `/icons/agents/${f}`;
      if (!referencedIcons.has(p)) warn(`icons: ${p} is not referenced by any index entry (informational — category fallback icons also live here)`);
    }
  }

  const anyFixed = SECTIONS.some((s) => s.fixed);
  if (fixMode) {
    if (anyFixed) console.log("Index files rewritten with recomputed contentHash values.");
    else console.log("All contentHash values already correct; index files unchanged.");
  }
}

if (warnings.length > 0) {
  console.log(`Warnings (informational, not errors): ${warnings.length}`);
  for (const w of warnings) console.log(`  - ${w}`);
}

if (errors.length > 0) {
  console.error(`Validation FAILED (${errors.length} error${errors.length > 1 ? "s" : ""}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log("OK: catalog.json manifest, 3 index files and all definitions are valid.");
process.exit(0);

