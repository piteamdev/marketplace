#!/usr/bin/env node
// Import: port agency-agents definitions into this repo as agents/<slug>.md (migration 2026-12-10).
// Sources (read-only): the agency-agents checkout under AGENCY_SRC (default /home/artur/projects/piteam/tmp/agency-agents),
// pinned by commit dca2ec4 in scripts/import-map.json. Our own 11 agents are converted JSON->md; their source
// definitions are snapshotted under scripts/our-agents/ so the import is reproducible after agents/*.json removal.
// Output: agents/<slug>.md (283 agency + 11 ours), agents/agents.json, skills/skills.json, apps/apps.json
// (schemaVersion 2 index entries), catalog.json rewritten as a v2 manifest, old agents/*.json removed.
// Idempotent: a second run produces byte-identical files.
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
const KEPT_NOTE = "piteam original (zmigrowane z JSON na markdown)";
const KEPT_HISTORY_NOTE = "Initial import from the OpenBot marketplace catalog (user-ordered migration, 2026-11-17). See LICENSES.md.";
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
  const icon = MAP.customIcons[slug] ?? divMeta.icon;
  const md = renderMd({
    name, description, category: f.div, updated, icon,
    color: divMeta.color, emoji, tools, skills: undefined, source, body: cleanBody,
  });
  const entry = { slug, name, description, category: f.div, version: VERSION, updated, icon };
  if (divMeta.color) entry.color = divMeta.color;
  if (emoji) entry.emoji = emoji;
  if (vibe !== undefined) entry.tagline = vibe;
  agents.push({ slug, md, entry, changelogNotes: IMPORT_NOTE(f.rel), changelogDate: updated });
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
  const md = renderMd({
    name: def.name ?? slug, description: def.description, category: def.category ?? prior?.category ?? "other",
    updated, icon: MAP.customIcons[slug] ?? OUR_ICON_FALLBACK[slug],
    color: undefined, emoji: undefined, tools: def.tools ?? undefined, skills: def.skills ?? undefined,
    source: "piteam original", body: def.systemPrompt.replace(/\n+$/, "") + "\n",
  });
  const entry = {
    slug, name: prior?.name ?? slug, description: def.description,
    category: def.category ?? prior?.category ?? "other", version: VERSION, updated,
    icon: MAP.customIcons[slug] ?? OUR_ICON_FALLBACK[slug],
  };
  agents.push({
    slug, md, entry, changelogNotes: KEPT_NOTE, changelogDate: updated,
    changelogHistory: [{ version: VERSION, date: updated, notes: KEPT_HISTORY_NOTE }],
  });
}

// ---------- step 5: render + write ----------
function renderMd({ name, description, category, updated, icon, color, emoji, tools, skills, source, body }) {
  const lines = [
    "---",
    `name: ${ystr(name)}`,
    `description: ${ystr(description)}`,
    `category: ${ystr(category)}`,
    `version: ${VERSION}`,
    `updated: ${updated}`,
    `icon: ${ystr(icon)}`,
  ];
  if (color) lines.push(`color: "${color}"`);
  if (emoji) lines.push(`emoji: ${ystr(emoji)}`);
  if (tools && tools.length > 0) lines.push(`tools: ${flowList(tools)}`);
  if (skills && skills.length > 0) lines.push(`skills: ${flowList(skills)}`);
  lines.push(`source: ${ystr(source)}`, "license: MIT", "---", "");
  return lines.join("\n") + body;
}

const bySlug = new Map(agents.map((a) => [a.slug, a]));
if (bySlug.size !== agents.length) die("duplicate output slugs");
if (!DRY) mkdirSync(join(REPO, "agents"), { recursive: true });
for (const a of agents) {
  if (!DRY) writeFileSync(join(REPO, "agents", `${a.slug}.md`), a.md, "utf8");
}
console.log(`wrote ${agents.length} agents/<slug>.md`);

// ---------- step 6: indexes + manifest ----------
const agentEntries = agents
  .slice()
  .sort((x, y) => x.slug.localeCompare(y.slug))
  .map((a) => {
    const p = join(REPO, "agents", `${a.slug}.md`);
    const entry = { ...a.entry, path: `agents/${a.slug}.md`, contentHash: DRY ? sha256Buf(Buffer.from(a.md, "utf8")) : sha256(p) };
    const log = [{ version: VERSION, date: a.changelogDate, notes: a.changelogNotes }];
    if (a.changelogHistory) log.push(...a.changelogHistory);
    entry.changelog = log;
    return entry;
  });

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
console.log(`wrote agents/agents.json (${agentEntries.length}), skills/skills.json (${skillsIndex.entries.length}), apps/apps.json (${appsIndex.entries.length}), catalog.json (manifest v2)`);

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

