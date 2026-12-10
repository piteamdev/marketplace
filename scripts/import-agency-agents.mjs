#!/usr/bin/env node
// Import: port agency-agents definitions into this repo as agents/<slug>.md (migration 2026-12-10).
// Sources (read-only): the agency-agents checkout under AGENCY_SRC (default /home/artur/projects/piteam/tmp/agency-agents),
// pinned by commit dca2ec4 in scripts/import-map.json. The 11 kept agents are treated as OpenBot-derived
// (conservative labeling pending authorship confirmation — see LICENSES.md); their source definitions are
// snapshotted under scripts/our-agents/ so the import is reproducible after agents/*.json removal.
// Output: agents/<slug>.md (283 agency + 11 kept), agents/agents.json, skills/skills.json, apps/apps.json
// (schemaVersion 2 index entries), catalog.json rewritten as a v2 manifest, old agents/*.json removed.
// Idempotent: an unchanged source leaves the definition file and its index entry untouched — version,
// changelog, name and description are preserved wholesale from the existing entry, so a re-run produces
// byte-identical output (run twice with --dry to verify). A changed source takes the upstream name/description,
// bumps the existing version's patch segment and prepends a changelog row (history kept, newest-first).
// Usage: node scripts/import-agency-agents.mjs [--dry]

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve, relative } from "node:path";

const REPO = resolve(import.meta.dirname, "..");
const MAP = JSON.parse(readFileSync(join(REPO, "scripts", "import-map.json"), "utf8"));
const AGENCY = resolve(process.env[MAP.agency.envVar] ?? MAP.agency.sourceDefault);
const AGENCY_COMMIT = MAP.agency.commit;
const DRY = process.argv.includes("--dry");
const NOW = "2026-12-10T00:00:00.000Z"; // fixed for deterministic re-runs; bump on re-migration
const VERSION = "1.0.0";
const IMPORT_NOTE = (srcRel) => `import z agency-agents@${AGENCY_COMMIT}: ${srcRel}`;
// Conservative labeling of the 11 kept agents: OpenBot-derived pending explicit authorship confirmation — see LICENSES.md.
const KEPT_SOURCE = "openbot-catalog";
const KEPT_LICENSE = "PolyForm-Noncommercial-1.0.0";
const KEPT_NOTE = `import z katalogu OpenBot (user-ordered migration); licencja ${KEPT_LICENSE} — see LICENSES.md`;
const UPDATE_NOTE = (source) => `update z ${source}: treść źródła zmieniona; version patch bump`;
/** Lucide icons (PascalCase) for our kept agents that have no custom icon in the map. */
const OUR_ICON_FALLBACK = {
  "debugging-partner": "Bug",
  "pr-shepherd": "GitPullRequest",
  "skill-smith": "Hammer",
  "launch-coordinator": "Rocket",
  "copy-editor": "PenLine",
  "spend-auditor": "Calculator",
  "bill-tracker": "Receipt",
  "campaign-analyst": "BarChart3",
  "request-triage-desk": "Inbox",
  "home-care-log": "Home",
  "dr-eggbot": "Bot",
};
/** Category fallback icon defaults — used only when a source has no usable icon for the agent (after customIcons). */
const CATEGORY_ICON_FALLBACK = { design: "/icons/agents/design.svg", research: "/icons/agents/research.svg" };
/** Terms that reference other harnesses/tools and are REPORTED ONLY (content stays verbatim). */
const LINT_TERMS = [
  ["Claude", /\bClaude(?:\s?Code)?\b/g],
  ["Cursor", /\bCursor\b/g],
  ["Gemini", /\bGemini\b/g],
  ["Copilot", /\bCopilot\b/g],
  ["TodoWrite", /\bTodo(?:Write|Read)\b/g],
  ["mcp__", /mcp__/g],
  ["Skill", /\bSkills?\b/g],
  ["WebFetch/WebSearch", /\bWeb(?:Fetch|Search)\b/g],
  ["Anthropic", /\bAnthropic\b/g],
  ["OpenAI/ChatGPT", /\b(?:OpenAI|ChatGPT|GPT-[35o])\b/g],
];

const sha256 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const sha256Buf = (buf) => createHash("sha256").update(buf).digest("hex");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
/** Bump the patch segment of a semver string (1.2.3 -> 1.2.4). */
const bumpPatch = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) die(`existing version ${JSON.stringify(v)} is not semver; cannot patch-bump`);
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
};

// YAML double-quoted-string escaping is valid YAML; plain scalars are emitted when unambiguous.
function ystr(s) {
  const v = String(s);
  const plainOk =
    v.length > 0 &&
    !/^\s|\s$/.test(v) &&
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(v) &&
    !/:\s/.test(v) &&
    !/:$/.test(v) &&
    !/\s#/.test(v) &&
    !/[\r\n\u0000-\u0008\u000b-\u001f]/.test(v) &&
    !/^(?:true|false|null|yes|no|on|off|~)$/i.test(v) &&
    !/^[-+]?\d+(?:\.\d+)?$/.test(v);
  return plainOk ? v : JSON.stringify(v);
}
function flowList(items) {
  return items.length === 0 ? "[]" : `[${items.map((i) => (ystr(i) === i ? i : JSON.stringify(i))).join(", ")}]`;
}
/** Parse `---\\n<frontmatter>\\n---\\n<body>`; the frontmatter ends at the NEXT line that is exactly `---`. */
function splitFrontmatter(text) {
  if (!text.startsWith("---\n")) throw new Error("definition does not start with frontmatter");
  const end = text.indexOf("\n---\n", 4);
  if (end === -1) throw new Error("frontmatter not closed");
  return { fm: text.slice(4, end), body: text.slice(end + 5) };
}
/** Read one scalar frontmatter value; strips one pair of surrounding quotes; no block-scalar support (source uses none). */
function fmValue(fmText, key) {
  const m = fmText.match(new RegExp(`^${key}[ \\t]*:[ \\t]*(.*)$`, "m"));
  if (!m) return undefined;
  let v = m[1].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  return v;
}
function gitDate(cwd, relPath) {
  return execFileSync("git", ["log", "-1", "--format=%cs", "--", relPath], { cwd, encoding: "utf8" }).trim();
}
const die = (msg) => { console.error(`FATAL: ${msg}`); process.exit(1); };

// ---------- step 1: contract preflight ----------
console.log(`agency source: ${AGENCY}`);
const agencyHead = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: AGENCY, encoding: "utf8" }).trim();
if (!AGENCY_COMMIT.startsWith(agencyHead.slice(0, 7)) && !agencyHead.startsWith(AGENCY_COMMIT.slice(0, 7))) {
  die(`agency-agents checkout is at ${agencyHead}, map pins ${AGENCY_COMMIT}; update the map or the checkout`);
}
if (execFileSync("git", ["status", "--porcelain"], { cwd: AGENCY, encoding: "utf8" }).trim() !== "" && !process.env.ALLOW_DIRTY_AGENCY) {
  die("agency-agents checkout is dirty (read-only source); clean it or set ALLOW_DIRTY_AGENCY=1");
}
const divisions = Object.keys(readJson(join(AGENCY, "divisions.json")).divisions);
if (divisions.includes("integrations")) die("integrations must not be a division (see divisions.json _note)");

const keptSlugs = Object.keys(MAP.kept);
const replacedSlugs = Object.keys(MAP.replaced);
const oldAgentSlugs = [...keptSlugs, ...replacedSlugs].sort();

// Catalog state: schemaVersion 2 = already migrated, index files are the source; 1 = pre-migration catalog.
const catalogPath = join(REPO, "catalog.json");
const catalog = readJson(catalogPath);
let priorSkills, priorApps, priorAgents;
if (catalog.schemaVersion === 2) {
  priorSkills = readJson(join(REPO, catalog.sections.skills)).entries;
  priorApps = readJson(join(REPO, catalog.sections.apps)).entries;
  priorAgents = readJson(join(REPO, catalog.sections.agents)).entries;
} else {
  priorSkills = catalog.skills;
  priorApps = catalog.apps;
  priorAgents = catalog.agents;
}

// (c) the mapped set of 28 must equal the agents[] of the pre-migration catalog.
// On a re-run (schemaVersion 2) the catalog is already the v2 manifest and agents/ holds all
// definitions, so contract (c) becomes a continuity check: kept slugs are in the index, replaced are not.
if (catalog.schemaVersion === 2) {
  const indexSlugs = new Set(priorAgents.map((a) => a.slug));
  for (const k of keptSlugs) if (!indexSlugs.has(k)) die(`re-run continuity: kept ${k} missing from agents index (contract c)`);
  for (const r of Object.keys(MAP.replaced)) if (indexSlugs.has(r)) die(`re-run continuity: replaced ${r} still in agents index (contract c)`);
} else {
  const catalogAgentSlugs = priorAgents.map((a) => a.slug).sort();
  if (JSON.stringify(oldAgentSlugs) !== JSON.stringify(catalogAgentSlugs)) {
    die(`mapped agents [${oldAgentSlugs}] != catalog agents [${catalogAgentSlugs}] (contract c)`);
  }
}

// ---------- step 2: collect agency agent files (recursive, exclusions per contract) ----------
const isAgentFile = (rel) =>
  rel.endsWith(".md") &&
  !/(^|\/)README\.md$/.test(rel) &&
  !/(^|\/)CONTRIBUTING[^/]*\.md$/.test(rel) &&
  !/(^|\/)examples\//.test(rel);
const agencyFiles = [];
for (const div of divisions) {
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        const rel = relative(AGENCY, p).split("\\").join("/");
        if (isAgentFile(rel)) agencyFiles.push({ div, rel });
      }
    }
  };
  walk(join(AGENCY, div));
}
if (agencyFiles.length !== 283) die(`expected 283 agency agent files, found ${agencyFiles.length} (contract: exactly 283)`);

// slug = filename; prefix with the division when it does not already start with "<division>-"
const slugFor = (rel, div) => {
  const base = rel.split("/").pop().replace(/\.md$/, "");
  return base.startsWith(`${div}-`) ? base : `${div}-${base}`;
};
const agencyBySlug = new Map();
for (const f of agencyFiles) {
  const slug = slugFor(f.rel, f.div);
  if (agencyBySlug.has(slug)) die(`duplicate agency slug ${slug} (${f.rel} vs ${agencyBySlug.get(f.rel).rel})`);
  agencyBySlug.set(slug, f);
}

// (a) every replaced target must exist; (b) kept must not collide with the agency set
for (const [ours, agency] of Object.entries(MAP.replaced)) {
  if (!agencyBySlug.has(agency)) die(`replaced ${ours} -> nonexistent agency slug ${agency} (contract a)`);
}
for (const k of keptSlugs) {
  if (agencyBySlug.has(k)) die(`kept ${k} collides with an agency slug (contract b)`);
}

// ---------- step 3: convert agency definitions ----------
const toolAlias = MAP.toolAliasMap; // Read->read, Write->write, Edit->edit, Bash->bash, Grep->grep, Glob->find, LS->ls
const builtinOrder = MAP.builtinTools; // canonical output order
const report = { skippedTools: [], lint: [], noVibe: [], servicesField: [], authorField: [], dates: new Map(), warnings: [] };
const agents = []; // {slug, md, entry, changelogNotes, changelogDate}
const divisionsMeta = readJson(join(AGENCY, "divisions.json")).divisions;

for (const [slug, f] of agencyBySlug) {
  const raw = readFileSync(join(AGENCY, f.rel), "utf8");
  const { fm, body } = splitFrontmatter(raw.replace(/\r\n/g, "\n"));
  const name = fmValue(fm, "name");
  const description = fmValue(fm, "description");
  const emoji = fmValue(fm, "emoji");
  const vibe = fmValue(fm, "vibe");
  const divMeta = divisionsMeta[f.div];
  if (!name || !description) die(`${f.rel}: missing name/description in frontmatter`);
  if (!divMeta?.icon || !divMeta?.color) die(`${f.div}: missing icon/color in divisions.json`);
  if (!emoji) report.warnings.push(`${f.rel}: no emoji in source frontmatter`);
  if (vibe === undefined) report.noVibe.push(f.rel);
  if (fmValue(fm, "services") !== undefined) report.servicesField.push(f.rel);
  if (fmValue(fm, "author") !== undefined) report.authorField.push(f.rel);

  // tools: keep ONLY piteam builtin tools; everything else is skipped and reported
  const skipped = [];
  const toolsRaw = fmValue(fm, "tools");
  let tools = [];
  if (toolsRaw) {
    for (const t of toolsRaw.split(",").map((s) => s.trim()).filter(Boolean)) {
      const mapped = toolAlias[t];
      if (mapped && builtinOrder.includes(mapped)) tools.push(mapped);
      else skipped.push(t);
    }
    tools = builtinOrder.filter((b) => tools.includes(b));
    if (skipped.length > 0) report.skippedTools.push([f.rel, skipped]);
  }

  const updated = gitDate(AGENCY, f.rel);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(updated)) die(`${f.rel}: no git date`);
  report.dates.set(updated, (report.dates.get(updated) ?? 0) + 1);

  // lint the whole definition (frontmatter + body) for foreign harness/tool names; content stays verbatim
  const full = fm + "\n" + body;
  const lintHits = LINT_TERMS.map(([label, re]) => [label, (full.match(re) ?? []).length]).filter(([, n]) => n > 0);
  if (lintHits.length > 0) report.lint.push([f.rel, lintHits]);

  const cleanBody = body.replace(/\n+$/, "") + "\n"; // normalize to exactly one trailing newline; otherwise verbatim
  const source = `agency-agents@${AGENCY_COMMIT} ${f.rel}`;
  const icon = MAP.customIcons[slug] ?? divMeta.icon ?? CATEGORY_ICON_FALLBACK[f.div];
  agents.push({
    slug,
    parts: {
      name, description, category: f.div, updated, icon,
      color: divMeta.color, emoji, tagline: vibe, tools, skills: undefined, source, license: "MIT", body: cleanBody,
    },
    changelogNotes: IMPORT_NOTE(f.rel),
    changelogDate: updated,
  });
}

// ---------- step 4: our kept agents (JSON -> md) ----------
const priorBySlug = new Map(priorAgents.map((a) => [a.slug, a]));
for (const slug of keptSlugs) {
  const snapPath = join(REPO, "scripts", "our-agents", `${slug}.json`);
  const livePath = join(REPO, "agents", `${slug}.json`);
  const srcPath = existsSync(snapPath) ? snapPath : livePath;
  if (!existsSync(srcPath)) die(`kept ${slug}: neither scripts/our-agents/${slug}.json nor agents/${slug}.json exists`);
  const def = readJson(srcPath);
  const prior = priorBySlug.get(slug);
  const updated = MAP.kept[slug].updated;
  if (!def.systemPrompt || !def.description) die(`kept ${slug}: missing systemPrompt/description`);
  agents.push({
    slug,
    parts: {
      name: def.name ?? slug, description: def.description, category: def.category ?? prior?.category ?? "other",
      updated, icon: MAP.customIcons[slug] ?? OUR_ICON_FALLBACK[slug],
      color: undefined, emoji: undefined, tagline: undefined, tools: def.tools ?? undefined, skills: def.skills ?? undefined,
      source: KEPT_SOURCE, license: KEPT_LICENSE, body: def.systemPrompt.replace(/\n+$/, "") + "\n",
    },
    changelogNotes: KEPT_NOTE,
    changelogDate: updated,
  });
}

// ---------- step 5: resolve against the current tree (preserve / update / fresh), then write ----------
function renderMd({ name, description, category, version, updated, icon, color, emoji, tools, skills, source, license, body }) {
  const lines = [
    "---",
    `name: ${ystr(name)}`,
    `description: ${ystr(description)}`,
    `category: ${ystr(category)}`,
    `version: ${version}`,
    `updated: ${updated}`,
    `icon: ${ystr(icon)}`,
  ];
  if (color) lines.push(`color: "${color}"`);
  if (emoji) lines.push(`emoji: ${ystr(emoji)}`);
  if (tools && tools.length > 0) lines.push(`tools: ${flowList(tools)}`);
  if (skills && skills.length > 0) lines.push(`skills: ${flowList(skills)}`);
  lines.push(`source: ${ystr(source)}`, `license: ${license}`, "---", "");
  return lines.join("\n") + body;
}

const bySlug = new Map(agents.map((a) => [a.slug, a]));
if (bySlug.size !== agents.length) die("duplicate output slugs");
const today = new Date().toISOString().slice(0, 10);
let preserved = 0, changed = 0, fresh = 0;

// Build a fresh index entry in the canonical key order; contentHash covers the final md bytes.
const entryOf = (a, changelog) => {
  const e = {
    slug: a.slug,
    name: a.parts.name,
    description: a.parts.description,
    category: a.parts.category,
    version: a.version,
    updated: a.parts.updated,
    icon: a.parts.icon,
  };
  if (a.parts.color) e.color = a.parts.color;
  if (a.parts.emoji) e.emoji = a.parts.emoji;
  if (a.parts.tagline !== undefined) e.tagline = a.parts.tagline;
  e.path = `agents/${a.slug}.md`;
  e.contentHash = sha256Buf(Buffer.from(a.md, "utf8"));
  e.changelog = changelog;
  return e;
};

if (!DRY) mkdirSync(join(REPO, "agents"), { recursive: true });
for (const a of agents) {
  const filePath = join(REPO, "agents", `${a.slug}.md`);
  const existing = priorBySlug.get(a.slug);
  const fileText = existsSync(filePath) ? readFileSync(filePath, "utf8") : undefined;
  if (existing && fileText !== undefined && renderMd({ ...a.parts, version: existing.version }) === fileText) {
    // Source unchanged since the last import: keep the file and the existing entry wholesale —
    // version/changelog/name/description stay byte-identical (idempotent re-runs, curator edits survive).
    a.entry = existing;
    a.md = null;
    preserved++;
    continue;
  }
  if (existing) {
    // Source content changed: upstream name/description, patch bump, prepend a changelog row (history kept).
    a.version = bumpPatch(existing.version);
    a.md = renderMd({ ...a.parts, version: a.version });
    a.entry = entryOf(a, [{ version: a.version, date: today, notes: UPDATE_NOTE(a.parts.source) }, ...existing.changelog]);
    changed++;
  } else {
    a.version = VERSION;
    a.md = renderMd({ ...a.parts, version: a.version });
    a.entry = entryOf(a, [{ version: VERSION, date: a.changelogDate, notes: a.changelogNotes }]);
    fresh++;
  }
  if (!DRY) writeFileSync(filePath, a.md, "utf8");
}
console.log(`agents/<slug>.md: ${preserved} preserved (source unchanged), ${changed} updated, ${fresh} new${DRY ? " — dry run: nothing written" : ""}`);
if (DRY && changed === 0 && fresh === 0) console.log("DRY RUN CLEAN: output is byte-identical to the current tree (0 files would change)");

// ---------- step 6: indexes + manifest ----------
const agentEntries = agents.map((a) => a.entry).sort((x, y) => x.slug.localeCompare(y.slug));
const indexOf = (kind, entries) => ({ schemaVersion: 2, kind, updatedAt: NOW, entries });
const agentsIndex = indexOf("agent", agentEntries);
const skillsIndex = indexOf("skill", priorSkills);
const appsIndex = indexOf("app", priorApps);
const manifest = {
  schemaVersion: 2,
  catalogVersion: "v3",
  updatedAt: NOW,
  repo: "https://github.com/piteamdev/marketplace",
  sections: { skills: "skills/skills.json", agents: "agents/agents.json", apps: "apps/apps.json" },
};
if (!DRY) {
  writeFileSync(join(REPO, "agents", "agents.json"), JSON.stringify(agentsIndex, null, 2) + "\n");
  writeFileSync(join(REPO, "skills", "skills.json"), JSON.stringify(skillsIndex, null, 2) + "\n");
  writeFileSync(join(REPO, "apps", "apps.json"), JSON.stringify(appsIndex, null, 2) + "\n");
  writeFileSync(catalogPath, JSON.stringify(manifest, null, 2) + "\n");
}
console.log(`agents/agents.json (${agentEntries.length}), skills/skills.json (${skillsIndex.entries.length}), apps/apps.json (${appsIndex.entries.length}), catalog.json (manifest v2)${DRY ? " — dry run: nothing written" : " written"}`);

// ---------- step 7: remove old agent JSON files (all 28 mapped) ----------
let removed = 0;
for (const slug of oldAgentSlugs) {
  const p = join(REPO, "agents", `${slug}.json`);
  if (existsSync(p) && !DRY) { rmSync(p); removed++; }
  else if (existsSync(p)) removed++;
}
console.log(`removed ${removed} old agents/<slug>.json`);

// ---------- step 8: reports ----------
const dateCounts = [...report.dates.entries()].sort((a, b) => b[1] - a[1]);
console.log(`\n== updated dates: ${dateCounts.length} unique across 283 agency files ==`);
for (const [d, n] of dateCounts.slice(0, 10)) console.log(`  ${d}: ${n}`);
if (dateCounts.length > 10) console.log(`  ... and ${dateCounts.length - 10} more`);
if (dateCounts.length === 1) console.log("  SANITY: all agency dates identical — upstream import commit date applies to all");

console.log(`\n== files with SKIPPED tools (only ${builtinOrder.join("/")} kept): ${report.skippedTools.length} ==`);
for (const [f, tools] of report.skippedTools) console.log(`  ${f}: skipped ${tools.join(", ")}`);

console.log(`\n== lint: foreign harness/tool names (REPORT ONLY, content unchanged): ${report.lint.length} files ==`);
for (const [f, hits] of report.lint) console.log(`  ${f}: ${hits.map(([l, n]) => `${l} x${n}`).join(", ")}`);

console.log(`\n== source fields NOT carried over ==`);
console.log(`  services: ${report.servicesField.length} files${report.servicesField.length ? " — " + report.servicesField.join(", ") : ""}`);
console.log(`  author: ${report.authorField.length} files (not carried per v2 contract)`);
console.log(`  no vibe (index has no tagline): ${report.noVibe.length} file(s)${report.noVibe.length ? " — " + report.noVibe.join(", ") : ""}`);
for (const w of report.warnings) console.log(`  WARN: ${w}`);
console.log(DRY ? "\n(dry run — nothing written)" : "\nDONE");

