# dsh-advisor-flow

<!-- npm badges (version/downloads) go back here once the npm package is published. -->
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

English | [简体中文](README.zh-CN.md)

A DeepSeek Harness (DSH) plugin that ports the [pi-advisor-flow](https://github.com/philipbrembeck/pi-advisor) executor/advisor workflow to DSH. Everyday work runs on the everyday model; at key decisions, after repeated failures and before a turn closes, a stronger advisor model provides a second opinion. The advisor only advises — it never takes over the work (no tools, no file edits), and the session owner keeps full configurability and visibility over cost, privacy and blocking behavior.

This fork retains the upstream pi-advisor-flow 0.8.2 integration and adds plan and baseline reviews. See [FORK.md](FORK.md) for the behavior changes and `RATIONALE/` for earlier decisions.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshot-consultation-dark.png">
    <img src="assets/screenshot-consultation-light.png" width="1000" alt="A DSH session in an isolated demo environment: the executor calls ask_advisor for a second opinion on a retry-strategy draft, the advisor consultation appears as a labeled sub-session entry, and the advice comes back to the executor with an adviceId">
  </picture>
</p>
<p align="center"><sub>The same clean isolated environment: the <a href="assets/screenshot-settings-light.png">web settings card</a> (also in <a href="assets/screenshot-settings-dark.png">dark</a>, with the <a href="assets/screenshot-settings-privacy-light.png">guideline gates &amp; privacy tiers</a> in <a href="assets/screenshot-settings-privacy-dark.png">dark</a>) and the <a href="assets/screenshot-status-light.png">/advisor status</a> readout with per-call usage, gate decision stats and remaining budget.</sub></p>

## How it works

- **On-demand consultation**: the executor calls the `ask_advisor` tool whenever it wants a second opinion — with no arguments for a general review, or with a question, a draft, a repo-context tier (it can only narrow the owner's allowed tier) and a hand-picked file list. Every answer carries an `adviceId` for later reference.
- **Manual consultation**: the session owner can trigger a consultation at any time with `/advisor-manual [focus]`, and cancel one in flight with `/advisor cancel`.
- **Hard loop gate**: when the same tool call with an equivalent signature repeats up to the threshold (default 3), the host intercepts the call *before* it executes and asks the advisor to review; the advisor answers with a three-value decision — `proceed | revise | blocked` — and `blocked` is handled according to the configured blocking mode (`warn-and-continue | block-tool | block-session`).
- **Executor guidelines**: before-plan / after-failure / before-completion guidelines are injected into the system prompt as soft constraints (on by default; the text matches the pi 0.8.2 English original verbatim).
- **Plan and baseline reviews (default)**: Advisor reviews a plan before host user approval, then reviews implementation changes against a saved Git snapshot before completion. `mode: soft` remains the default; optional `mode: hard` adds the upstream per-turn review when no baseline change needs review.
- **Outcome recording**: the `record_advisor_outcome` tool lets the executor voluntarily record whether an advice was followed and validated (one-shot JSONL entries, advice text stored as an HMAC hash; off by default).
- **Usage ledger and status**: per-call and cumulative input/output/cache tokens with cost details, categorized by trigger (on-demand / manual / gate); `/advisor status` shows the model routing, gate state and gate decision statistics.
- **Privacy tiers**: ordinary consultation uses `off | summary | full` repo context and requires independent opt-in for file attachments. Baseline code review defaults to sending tracked patches through `privacy.codeReviewDiff`, independently of that tier. Untracked bodies still require opt-in. When enabled, secret redaction runs before truncation.
- **Failure policy**: ordinary consultation failures return control; loop failures follow `failureMode`. Plan review failures deny exit and baseline review failures oppose completion until retried or explicitly skipped.

## Install

The fork changes are available on the implementation branch and have not been published to npm:

```sh
dsh plugin --profile web add github:ipfans/dsh-advisor-flow#feat/plan-baseline-reviews
```

The repository includes the built settings card. If it does not appear after installing, restart `dsh web` once.

No host source patches and no postinstall scripts — plugin integration uses the standard `dsh.bundle` manifest (`cordis.patch.yml` declares the plugin's insertion). The host checks `engines.dsh`; `dsh.compat` records the same version range and integration seams.

## Requirements

- DSH prereleases listed in [COMPATIBILITY.md](COMPATIBILITY.md): all ten versions have published-type checks; nine pass installed-host runtime tests. `0.2.3-alpha.1` has a host dependency startup defect before plugin loading. Stable `0.2.2` and `0.2.3` are untested.
- An advisor model reachable through DSH's own model routing — pick any provider/model already configured in DSH; the plugin reuses the host LLM service and never talks to providers directly.

## Configuration

Configuration lives in the `advisor-flow` namespace of `settings.yaml` and can also be edited in the web settings card. Changes apply live, no restart needed. Highlights:

- Enable prerequisites: set both `advisor.provider` and `advisor.model`; incomplete configuration disables the feature and `/advisor status` explains why. The legacy `enabled` configuration key is ignored; `/advisor on|off` controls the session switch.
- `mode` — intervention strength: `soft` (default; upstream guidelines) or `hard` (optional upstream per-turn completion review). The two implementation reviews are separate switches.
- `advisor.callTimeoutMs` — overall timeout for one consultation, default 600000 ms (10 minutes).
- `advisor.maxTokens` — output cap for one consultation; by default it follows the host's configured cap for the selected model.
- Loop-gate threshold defaults to 3 (minimum 2); the three guidelines and the loop gate are on by default; secret redaction is off by default (enable it in the settings card — recommended, secret-shaped values are then sent as placeholders).
- `privacy.repoContext` (`off | summary | full`, default `summary`), `privacy.fileContent` / `privacy.untrackedContent` / `privacy.trackedFileContent` (default `false`), per-tool disclosure policies via `toolPolicies`.
- For the full key list, `lib/config.js` is the source of truth for the namespace contract, and `SOLUTION.md#产品契约` documents every key with its default.

```yaml
advisor-flow:
  advisor:
    provider: deepseek-official
    model: deepseek-reasoner
  mode: soft
  planReview: { enabled: true, failureMode: block-tool }
  codeReview: { enabled: true, failureMode: block-close }
  gates:
    plan: { enabled: true }
    failure: { enabled: true }
    loop: { enabled: true, threshold: 3 }
    completion: { enabled: true }
  failureMode: block-tool
  privacy:
    repoContext: summary
    codeReviewDiff: true
    untrackedContent: false
    redactSecrets: true
```

See [FORK.md](FORK.md) for baseline storage, privacy exceptions, recovery and upstream differences.

## Commands

- `/advisor-manual [focus]` — start a manual consultation immediately; cancel one in flight with `/advisor cancel`.
- `/advisor [on|off|toggle|status|gates|cancel]` — session-level switch and status queries; bare `/advisor` toggles.

- `/advisor pin-baseline` — capture the pre-implementation commit and worktree snapshot without calling Advisor.
- `/advisor code-review` — review changes against that snapshot.
- `/advisor skip-code-review` — explicitly skip review for current changes; future mutations re-enable it.
- `/advisor status` — includes both baseline IDs and failures.
- `/plan off` — bypasses plan-text review and captures a baseline if none exists.

## Development

```sh
npm test                # unit tests (node --test)
npm run build:client    # rebuild the web settings-card client bundle
node scripts/screenshot.mjs shots   # regenerate README screenshots in an isolated demo environment
```

Commit and verification gates (AgentMap living docs + `.githooks/`) are described in `CONVENTIONS.md`.

## Acknowledgments & Disclaimers

- This project ports the executor/advisor workflow of the MIT-licensed [`pi-advisor-flow`](https://github.com/philipbrembeck/pi-advisor) (version 0.8.2) to DeepSeek Harness; the guideline and protocol texts are kept verbatim where the host allows it. Thanks to the original author for the design.
- Advisor reviews are model output, not ground truth: treat them as a second opinion, not as a verification oracle.
- 99.99% of this project's code and documentation was written and reviewed by AI, so bugs and doc/code drift are quite likely. If you run into any problems, please open an issue.

## License

MIT — see [LICENSE](LICENSE) for the full text.
