# Fork behavior

This fork starts at upstream ccll/dsh-advisor-flow commit `8111323`. It retains the consultation engine, loop gate, settings card, usage tracking, privacy controls, and tool-less Advisor guard.

- `mode` stays `soft`. The upstream README's hard default was stale; optional hard turn review remains available.
- Plan review is a separate hard gate before host user approval. Failure blocks only the exit tool; `/plan off` remains an explicit bypass.
- Completion review compares the current repository with a persisted pre-implementation snapshot. Approved plans, `/plan off`, the first configured mutating tool, and `/advisor pin-baseline` can capture it. Capture runs once and does not call Advisor.
- The awaited post-execute hook captures approved plans before subsequent batch tools. A synchronous result observer cannot provide that guarantee.
- Both IDs appear in `/advisor status`. Records live under `$XDG_STATE_HOME/dsh-advisor-flow` or `~/.local/state/dsh-advisor-flow`, keyed by a SHA-256 session ID. Git snapshot objects are local, unreferenced commits; no branch, user index, stash, or worktree is changed. `appendPluginRecord` is never called.
- `/advisor code-review` reviews the original baseline. `/advisor skip-code-review` explicitly skips current changes without claiming approval. Lost or invalid baselines never fall back to current HEAD. Recovery follows durable child catalogs; unavailable delegated histories require an explicit skip instead of a late baseline.
- `privacy.codeReviewDiff: true` intentionally permits tracked patches for baseline review even when ordinary consultation uses `repoContext: summary`. `privacy.untrackedContent` stays false. Withheld, binary, or truncated bodies mark the review incomplete. Enable `privacy.redactSecrets` for secret-shaped-value redaction before truncation.
- Dirty submodules fail capture/review visibly because their contents are not represented by the parent Git tree. Clean submodule pointers are supported. Ignored files are outside Git snapshots. Dangling baseline objects may be removed by Git GC; this blocks completion until explicitly skipped.
- Baseline review runs first; optional per-turn review runs only when no implementation difference remains. Successful fingerprints are reused until work or disclosure settings change.
- Host APIs are feature-detected. Missing plan mode is visible in status and preserves first-mutation capture. Compatibility declarations and evidence are in [COMPATIBILITY.md](COMPATIBILITY.md).

The Chinese design takes precedence over the execution brief. Its section 6.3 keeps untracked bodies private by default, and section 6.4 limits optional turn review to cases with no implementation differences. The implementation follows both clarifications. The caller's explicit remote instructions supersede the design's `--org ""` example; the fork was created with `gh repo fork ccll/dsh-advisor-flow --clone=false`.

Known runtime limit: the unmodified published dsh 0.2.3-alpha.1 host fails during its own LLM initialization. All ten releases pass API type and packed installation checks; nine run the plugin workflow. No dsh patch or dependency override is supplied.
