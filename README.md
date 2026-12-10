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
icons/agents/*.svg                 # a few custom agent icons; everything else uses Lucide names
validate.mjs                       # contract validator (plain Node >= 22, no dependencies)
scripts/import-agency-agents.mjs   # reproducible, idempotent import from agency-agents
scripts/import-map.json            # source of truth for the 2026-12-10 migration mapping
scripts/our-agents/*.json          # snapshots of the 11 piteam-original agents (import source)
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
# skills: [a, b]             # optional (piteam originals)
source: agency-agents@dca2ec4 engineering/engineering-code-reviewer.md
license: MIT
---
<prompt body, verbatim 1:1>
```

`tagline` (card subtitle) lives in the **index entry**, not the frontmatter — it is the source `vibe`
field and is omitted when the source has none.

### Provenance

- **283 of 294** agents are imported from [agency-agents@dca2ec4](https://github.com/piteamdev/agency-agents)
  (MIT) — see [LICENSES-AGENTS.md](LICENSES-AGENTS.md). Prompt bodies are imported verbatim.
- **11** agents are piteam originals, converted JSON → markdown (migration 2026-12-10).
- The import is reproducible and idempotent: `node scripts/import-agency-agents.mjs`
  (`AGENCY_SRC` env overrides the source checkout; mapping/rules live in `scripts/import-map.json`).

## Known gaps

- **Foreign harness mentions in imported prompts.** Agency-agents prompts were written for other
  ecosystems: 40 of 294 files mention foreign tools/harnesses by name (e.g.
  `agents/specialized-zk-steward.md`: Claude ×2, Cursor ×3, "Skill" ×4, OpenAI/ChatGPT ×1;
  `agents/engineering-ats-validator-architect.md`: Claude ×1, Cursor ×1, "Skill" ×13). Per contract the bodies
  are imported 1:1 — those names are inert text; the `tools` frontmatter field only ever carries piteam
  builtin tools (source `WebFetch`/`WebSearch`/`Task`/MCP tools were dropped in 16 files).
- **`updated` is upstream recency, not piteam review.** For imported agents it is the last commit date of
  the source file in agency-agents (42 distinct dates, 2026-03-10 … 2026-10-18; the 11 originals: 2026-11-17).
- `engineering-cms-developer` has no `vibe` in the source → its index entry carries no `tagline`.
- Source fields `services` (4 files) and `author` (7 files) are not carried in v2.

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
non-empty agent `name` + body, `icon` = Lucide name | `/icons/…` | http(s) URL, `tools ⊆ BUILTIN_TOOLS`.
Duplicate `updated` dates are printed as a report (warnings), not errors. Orphan definition files not
referenced by any index are errors.

CI runs `npm run validate` on every push and PR (`.github/workflows/validate.yml`).

## License

Repo content: MIT — see [LICENSE](LICENSE). 283 agent definitions are additionally covered by the
agency-agents MIT license — full text and scope: [LICENSES-AGENTS.md](LICENSES-AGENTS.md).
For the 2026-11-17 OpenBot migration history see [LICENSES.md](LICENSES.md).
