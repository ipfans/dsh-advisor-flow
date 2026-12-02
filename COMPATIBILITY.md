# dsh compatibility

Verified on 2026-12-02 with Node 24.22.1 and TypeScript 5.9.3. The plugin version is independent of the host version.

| dsh release | Published API types | Packed install | Plugin workflow | Without plan mode |
|---|---|---|---|---|
| 0.2.2-alpha.2 | Pass | Pass | Pass | Pass |
| 0.2.2-alpha.3 | Pass | Pass | Pass | Pass |
| 0.2.2-rc.1 | Pass | Pass | Pass | Pass |
| 0.2.2-rc.2 | Pass | Pass | Pass | Pass |
| 0.2.2-rc.3 | Pass | Pass | Pass | Pass |
| 0.2.2-rc.4 | Pass | Pass | Pass | Pass |
| 0.2.2-rc.5 | Pass | Pass | Pass | Pass |
| 0.2.3-alpha.1 | Pass | Pass | Host initialization blocked | Host initialization blocked |
| 0.2.3-alpha.2 | Pass | Pass | Pass | Pass |
| 0.2.3-alpha.3 | Pass | Pass | Pass | Pass |

`engines.dsh`, `dsh.compat.dsh`, and dsh peer ranges use `>=0.2.2-alpha.2 <0.2.3 || >=0.2.3-alpha.1 <0.2.4`. Earlier versions are outside this promise. The range admits future stable releases, but those need fresh verification.

Types were checked with `--strict --skipLibCheck` against every published package. Packed installs retained normal npm peer validation, explicitly aligning every dsh peer to the exact host release. Host profiles disable automatic peer installation; ordinary npm auto-install can otherwise select newer browser peers incompatible with an older host.

Runtime checks use real Cordis, session, agent, tool executor, commands, user questions and plan mode services with a deterministic tool-less LLM. They exercise Advisor denial before approval, real host approval, capture before later same-batch writes, dirty and untracked snapshots, baseline review, and profiles without plan mode. They do not make live model calls or boot the full CLI/native runtime. A separate real-browser card test with a mocked configForms adapter passed; see [browser evidence](tasks/evidence/T-038/browser-check.txt). All ten source tags passed 18 seam assertions.

## Published alpha.1 limitation

`dsh@0.2.3-alpha.1` requires Cordis `~4.1.0`, whose only published match is 4.1.0. That package does not export `Context.root`; its host protocol package nevertheless uses `ctx[Context.root]`. Official `LlmRuntime` initialization fails before this plugin loads. Tagged TypeScript source has the symbol; the published compiled package does not. No host patch or dependency override was applied. Runtime compatibility for this release remains unverified.

## Stable API use

- Plan review uses `tools/pre-execute`; capture uses awaited `tools/post-execute` and `result.value.approved`.
- Plan events arrive via `session/event`; public `planMode.get/set` are detected as an optional service.
- Session ancestry follows `parentSession` only for `origin: subagent`; historical forks remain independent.
- The Cordis root adapter detects `Context.root` or the older `ctx.root` property.
- Tools register with one argument. Prompt sections use unique names and stable fields. LLM requests omit custom `purpose`.
- Missing critical seams are reported in status or fail activation. No experimental session record API is used.

## Evidence

[Matrix](tasks/evidence/T-038/final-results.json), [tag assertions](tasks/evidence/T-038/tag-results.json), [API contract](tasks/evidence/T-038/seams.ts), and [runtime smoke](tasks/evidence/T-038/plugin-smoke.mjs) preserve the verification inputs. The packed and final-check scripts in that directory record the original scratch paths (`/tmp/dsh-compat`) and workspace path; adapt these paths when rerunning elsewhere. The execution report records full logs and the reproducible scratch setup.
