# piteamdev/marketplace

Public marketplace catalog of definitions for [piteam](https://github.com/piteamdev): skills, agents and apps.

## Layout (v2, 2026-12-10)

```
catalog.json                       # manifest (schemaVersion 2): points at the three section indexes
agents/agents.json                 # agent index  → agents/<slug>.md
skills/skills.json                 # skill index  → skills/<slug>/SKILL.md
apps/apps.json                     # app index    → apps/<slug>.json
agents/<slug>.md                   # agent definitions (markdown: frontmatter + prompt body)
skills/<slug>/SKILL.md             # skill definitions (unchanged from v1)
apps/<slug>.json                   # app definitions (kind: "mcp" | "treg", unchanged)
icons/agents/*.svg                 # custom icons (importer customIcons map) + category fallback defaults (design.svg, research.svg)
validate.mjs                       # contract validator (plain Node >= 22, no dependencies)
scripts/import-agency-agents.mjs   # reproducible, idempotent import from agency-agents
scripts/import-map.json            # source of truth for the 2026-12-10 migration mapping
scripts/our-agents/*.json          # snapshots of the 11 kept agents (import source)
```

`catalog.json` carries no entries inline — it is a manifest:

```json
{ "schemaVersion": 2, "catalogVersion": "v3", "updatedAt": "…", "repo": "https://github.com/piteamdev/marketplace",
  "sections": { "skills": "skills/skills.json", "agents": "agents/agents.json", "apps": "apps/apps.json" } }
```

Each index file is `{ schemaVersion: 2, kind: "agent"|"skill"|"app", updatedAt, entries: [...] }`. Each entry has:
`slug` (`^[a-z0-9][a-z0-9-]*$`, unique per section **and globally**), `name`, `description`, `category`,
`version` (semver), `updated` (YYYY-MM-DD; required for agents), `icon`, optional `color`/`emoji`/`tagline`,
`path` (exactly `agents/<slug>.md` / `skills/<slug>/SKILL.md` / `apps/<slug>.json`), `contentHash`
(sha256 hex of the **raw bytes** of the definition file) and `changelog` (newest-first;
`changelog[0].version == version`).

piteam compares `version` + `contentHash` to decide `installed` vs `update`; the hash makes updates
deterministic — version alone is advisory.

## Agent definitions

An agent is a markdown file: YAML frontmatter + prompt body (the body **is** the `systemPrompt`).

```yaml
---
name: Code Reviewer
description: …
category: engineering        # source division
version: 1.0.0
updated: 2026-03-12          # last commit date of the definition (see Known gaps)
icon: Code                   # Lucide name | /icons/agents/*.svg | http(s) URL
color: "#3B82F6"             # division color (agency agents)
emoji: 👁️                    # from the source
# tools: [read, edit]        # optional; ONLY builtin: read bash edit write grep find ls
# skills: [a, b]             # optional (kept agents)
source: agency-agents@dca2ec4 engineering/engineering-code-reviewer.md
license: MIT
---
<prompt body, verbatim 1:1>
```

`tools` semantics for agents: **absent** means the harness default builtin tool set (`read`, `bash`,
`edit`, `write`, `grep`, `find`, `ls`); **present** restricts the agent to exactly the listed tools —
nothing else, and no non-builtin names are allowed.

`tagline` (card subtitle) lives in the **index entry**, not the frontmatter — it is the source `vibe`
field and is omitted when the source has none.

### Provenance

- **283 of 294** agents are imported from [agency-agents@dca2ec4](https://github.com/piteamdev/agency-agents)
  (MIT) — see [LICENSES-AGENTS.md](LICENSES-AGENTS.md). Prompt bodies are imported verbatim.
- **11** agents are kept piteam agents, converted JSON → markdown (migration 2026-12-10); conservatively
  labeled OpenBot-derived (`source: openbot-catalog`, PolyForm Noncommercial 1.0.0) pending explicit
  authorship confirmation — see [LICENSES.md](LICENSES.md).
- The import is reproducible and idempotent: `node scripts/import-agency-agents.mjs`
  (`AGENCY_SRC` env overrides the source checkout; mapping/rules live in `scripts/import-map.json`).
  An unchanged source leaves the file and its index entry untouched; a changed source bumps the
  existing version's patch segment and prepends a changelog row (history kept).

## Known gaps

- **Foreign harness mentions in imported prompts.** Agency-agents prompts were written for other
  ecosystems: 37 of 294 files mention foreign tools/harnesses by name in the prompt body (38 of 294
  when frontmatter descriptions are counted; verified 2026-12-10 against the shipped files), e.g.
  `agents/specialized-zk-steward.md`: Claude ×2, Cursor ×3, "Skill" ×4, OpenAI/ChatGPT ×1;
  `agents/engineering-ats-validator-architect.md`: Claude ×1, Cursor ×1, "Skill" ×13. Per contract the bodies
  are imported 1:1 — those names are inert text; the `tools` frontmatter field only ever carries piteam
  builtin tools (source `WebFetch`/`WebSearch`/`Task`/MCP tools were dropped in 16 files).
- **`updated` is upstream recency, not piteam review.** For imported agents it is the last commit date of
  the source file in agency-agents (42 distinct dates, 2026-03-10 … 2026-11-06; the 11 kept agents: 2026-11-17).
- `engineering-cms-developer` has no `vibe` in the source → its index entry carries no `tagline`.
- Source fields `services` (4 files) and `author` (7 files) are not carried in v2.

## Migrating consumers from catalog v1

`catalog.json` is no longer an entry list — it is a manifest. Consumers written against v1:

1. **Branch on `schemaVersion`.** `1` = legacy catalog with inline `skills`/`agents`/`apps` arrays;
   `2` = manifest whose `.sections` maps each section to its index file (currently `skills/skills.json`,
   `agents/agents.json`, `apps/apps.json`). Entry objects inside the section indexes keep the v1 shape.
2. **`catalogVersion` moved in place**: `v2` → `v3` — same field, same file, new value. Treat it as
   advisory; update detection is per entry via `version` + `contentHash`.
3. **Fetch each section index**, then the per-entry definition files its `path` fields point at, and
   merge the sections back into your local view.

### Replaced v1 agents

17 v1 agent slugs were superseded by agency-agents definitions on 2026-12-10 (mapping generated from
`scripts/import-map.json`, key `replaced`):

| v1 agent (removed) | v2 replacement |
| --- | --- |
| `accessibility-desk` | `testing-accessibility-auditor` |
| `application-security-reviewer` | `security-appsec-engineer` |
| `call-coach` | `sales-coach` |
| `chief-of-staff` | `specialized-chief-of-staff` |
| `code-review-partner` | `engineering-code-reviewer` |
| `code-reviewer` | `engineering-code-reviewer` |
| `customer-support-partner` | `support-support-responder` |
| `design-critic` | `design-ui-finish-gate-reviewer` |
| `handoff-spec-writer` | `design-ux-architect` |
| `hiring-partner` | `specialized-recruitment-specialist` |
| `ops-digest` | `project-management-studio-operations` |
| `project-partner` | `project-management-project-manager-senior` |
| `prospect-researcher` | `sales-outbound-strategist` |
| `prototype-builder` | `engineering-rapid-prototyper` |
| `qa-tester` | `testing-evidence-collector` |
| `research-analyst` | `research-synthesist` |
| `search-content-planner` | `marketing-seo-specialist` |

## Adding / changing a definition

1. Edit the definition file (`agents/<slug>.md`, `skills/<slug>/SKILL.md` or `apps/<slug>.json`).
2. Bump `version` in the section index and prepend a `changelog` entry (newest-first, `changelog[0].version == version`).
3. `npm run fix-hashes` (recomputes `contentHash`), then `npm run validate` — must exit 0.
4. Commit and push. piteam detects the change via `check-updates` (fetches `catalog.json`, then the section index) and offers the update.

## Validation

```
npm run validate      # validate manifest, indexes and all definitions; exit 1 + error list on failure
npm run fix-hashes    # recompute contentHash values in the three index files (author convenience)
```

The validator enforces: manifest shape (v2, no inline entries), index shape (`schemaVersion` 2, `kind`),
path↔slug↔extension consistency, sha256 `contentHash`, slug uniqueness (per section and global),
changelog ordering (`changelog[0].version == version`, dates newest-first), LF endings without BOM,
non-empty agent `name` + body, agent frontmatter ⇄ index agreement for the six required fields (`name`,
`description`, `category`, `version`, `updated`, `icon`), `icon` = Lucide name | `/icons/…` (must resolve
to an existing repo file) | http(s) URL, `tools ⊆ BUILTIN_TOOLS`.
Duplicate `updated` dates are printed as a report (warnings), not errors. Orphan definition files not
referenced by any index are errors; icon files under `icons/agents/` that no index entry references are
informational warnings (category fallback defaults also live there).

CI runs `npm run validate` on every push and PR (`.github/workflows/validate.yml`).

## License

- **OpenBot-derived content — PolyForm Noncommercial 1.0.0** (commercial use requires OpenBot rights —
  see [LICENSES.md](LICENSES.md)): the content migrated from the OpenBot catalog — 41 skills + 254 apps,
  plus the 11 kept agents (`bill-tracker`, `campaign-analyst`, `copy-editor`, `debugging-partner`,
  `dr-eggbot`, `home-care-log`, `launch-coordinator`, `pr-shepherd`, `request-triage-desk`,
  `skill-smith`, `spend-auditor`), labeled `source: openbot-catalog` per file.
- **piteam-original — MIT** ([LICENSE](LICENSE)): the original seed entries `skills/code-review`,
  `agents/code-reviewer`, `apps/context7`.
- **agency agents — MIT**: the 283 imported agent definitions, licensed under agency-agents (MIT) —
  full text and scope: [LICENSES-AGENTS.md](LICENSES-AGENTS.md).
- The OpenBot/PolyForm labeling of the 11 kept agents is the conservative reading pending explicit
  authorship confirmation (provenance evidence: [LICENSES.md](LICENSES.md) and the `changelog` entries
  in `agents/agents.json`). Repo infrastructure (validator, import scripts, docs) is MIT.
