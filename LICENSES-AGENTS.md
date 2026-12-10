# Licencje definicji agentów

## Import z agency-agents (2026-12-10)

**283 z 294** definicji agentów (`agents/*.md`) pochodzi z repozytorium
[agency-agents](https://github.com/piteamdev/agency-agents), commit **`dca2ec4`**
(pole `source` w frontmatterze każdego pliku wskazuje dokładną ścieżkę źródłową:
`agency-agents@dca2ec4 <dywizja>/<plik>.md`).

Pozostałe **11** definicji to zachowane agenty piteam, z konserwatywną etykietą pochodzenia
OpenBot (`source: openbot-catalog`, `license: PolyForm-Noncommercial-1.0.0`; do potwierdzenia
autorstwa — patrz [LICENSES.md](LICENSES.md) oraz README „License"): `bill-tracker`, `campaign-analyst`,
`copy-editor`, `debugging-partner`, `dr-eggbot`, `home-care-log`, `launch-coordinator`, `pr-shepherd`,
`request-triage-desk`, `skill-smith`, `spend-auditor`.

Definicje z agency-agents są objęte następującą licencją (pełny tekst pliku
`LICENSE` checkoutu `agency-agents` @ `dca2ec4`, przechowany 1:1):

```
MIT License

Copyright (c) 2025 AgentLand Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Import był idempotentny i odtwarzalny: `node scripts/import-agency-agents.mjs`
(mapowanie i reguły: `scripts/import-map.json`). Pole `updated` w indeksie
`agents/agents.json` pochodzi z historii git repozytorium agency-agents — patrz
„Known gaps" w [README.md](README.md).
