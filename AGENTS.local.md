# digital-work-order Local Rules

This repository contains the digital dental work order application.

## Required Reading (Local)

- Read `CURRENT_STATUS.md` at the start of work; it is the current-state checkpoint for this repository.
- Read `docs/learnings.md` when it exists. Treat `docs/session-handoff.md` as historical handoff context, not as the current-state source of truth.

## Project Context

- The source of truth for business and screen behavior is `docs/design.md`.
- Do not duplicate detailed specifications here. Refer to `docs/design.md` before changing behavior.
- The main verification environment is iPad Safari.
- Apple Pencil use is an important target interaction.
- The app is currently centered on HTML, CSS, and JavaScript.
- The repository currently has no DB, SQLite, or migration system.
- The app uses `localStorage`.
- PDF and print behavior are implemented in the repository.
- Touch, pointer, and handwriting behavior are implemented in the repository.

## 開発フロー（簡素版）

この節は、このrepositoryでのAI開発フローとマージ条件の正本です（納品・請求アプリで2026-12-01に本人が承認した簡素版を、このrepository向けに直したもの）。共通の`AGENTS.md`・`OPERATIONS.md`・`.agents/skills/`の記載、および本ファイル内の旧手順（「Independent Third-Party Audit」「Roles And Default Flow」）と食い違う場合は、この節を優先します。ただし、次は常に適用します。

- `CORE.md`の「安全の下限」
- 本ファイルの「Real-Device Preview Identity Gate」「Changes That Usually Need Real-Device UI Checks」「Important Protection Targets」「Repository-Local Git And Work Rules」（force pushは常に禁止）「Human Decision Boundary」

### 流れ（6段階）

1. 依頼・目的確定 — 大きな新機能のときだけ企画書1枚（`project-intake`）を作る。
2. 着手前の安全確認 — 下の確認リストで行い、結果をPR本文に書く。
3. 実装 — feature branchで行い、架空データだけを使う。
4. テスト・必要な実機確認 — 変更の種類に応じて選ぶ。合格済みで対象が変わっていない結果は再利用する。
5. 独立最終監査 — 実装したAIとは別の製品のAIが、下の「マージ条件」を確認する。
6. 本人承認・マージ・結果確認。

### 着手前の安全確認（確認リスト）

スクリプトによる証明書類は不要です。

- 正しいrepository・branchで、最新の`main`から作業しているか。既存のPRを続ける場合は、そのPRの最新HEADから作業しているか。
- 患者情報・実データ・秘密情報に触れないか（このrepositoryは公開されている）。
- `docs/design.md`と承認済みの画面を変えないか（変える場合は、事前に本人の明示承認を得る）。
- 外部サービス・有料機能・認証設定の追加や変更がないか（ある場合は事前に調べ、本人へ確認）。
- 依頼が曖昧で、解釈によって結果が変わる場合は、実装前に質問する。

### マージ条件（この6つだけ）

1. 監査した版とマージする版が一致し、baseが最新であること。PRのHEADは`--match-head-commit <監査済みSHA>`で照合し、監査時のbase SHAと、マージ直前に読み取った最新`main`のSHAが一致することを別に確認する。どちらかが一致しなければマージせず、再監査する。
2. 必要なテストに合格していること。`main`でも失敗する既知のテストがある場合は、失敗が`main`と同じものだけであることを、テスト名で照合する。
3. 差分が、依頼と承認済み仕様の範囲内であること。依存関係・保存形式・設定の変更があれば、その理由も確認する。
4. 画面・PDF・手書きに影響する変更には、実機の証拠があること。
5. 実データ・秘密情報・患者情報を含まないこと。
6. 実装したAIとは別の製品のAIによる独立監査がPASSであること（例：Claudeが実装したらGPTが監査）。

### 必須にしないもの

ファイルは削除せず残し、使うかどうかは任意とします。

- `implementation-route-receipt.mjs`等の実装経路の証明、各種receipt、`staged-reality-gate.mjs`・`human-visual-review-gate.mjs`の合格証、`stagnation-watch.mjs`
- `research-gate.mjs`、`work-start-guard.mjs`、`canonical-contract-gate.mjs`、`human-decision-sync.mjs`（上の確認リストで代替する）
- `final-pr-audit`の条件のうち、上の「マージ条件」6つ以外のもの

### マージの実行

- 本人がPR番号を示して承認した後、ChatGPT側の既存経路が`gh pr merge <PR> --squash --match-head-commit <監査済みSHA>`で実行する。「次」「進めて」「OK」は承認とみなさない。
- Claudeはマージしない。
- 承認後にHEADが変わった場合は、再監査と再承認を行う。
- このrepositoryはGitHub Pagesが有効なため、`main`への反映が公開ページに及ぶ可能性がある。承認を求めるときに、そのことを書く。

### 必須の関門を増やすとき

- この節の必須項目を追加・強化するには、本人の明示承認が必要です。不具合が起きても、AIが自動で関門を追加しません。

### 共通基盤（ai-dev-foundation）との関係

- 共通基盤からの同期は、本人が再開を決めるまで停止する。同期済みのファイルは残し、編集しない。
- 共通基盤の版が最新でないことは、作業を止める理由にしない。

## Basic Verification

- Run `node --check` for changed JavaScript files when applicable.
- Run `git diff --check` before reporting implementation completion.
- Confirm the changed file list.
- Confirm there are no unintended diffs.

## Debug & Automated Verification

- For debugging, PDF/print regressions, layout regressions, or deciding
  whether a real-device check is actually necessary, use the
  `debug-verification` skill (`.agents/skills/debug-verification/SKILL.md`).
- It runs an automated-first verification workflow before requesting a human
  check, and applies a three-question check before any real-device or manual
  confirmation request. It specializes "Human Decision Boundary" above for
  that recurring situation; it does not replace it.
- Protected data for this repository is defined above in "Important
  Protection Targets"; `debug-verification` does not redefine it.
- This is a repository-local skill, not yet synchronized from
  `ai-dev-foundation` — the same treatment as `manual-ui-smoke-test`.

## Real-Device Preview Identity Gate

Before giving a human any iPad/Safari verification URL, the AI must use a target-commit clean worktree and a dedicated preview port, then run `tools/real-device-preview-gate.mjs`.

A URL may be shown only when the gate proves: exact target HEAD SHA, local HTTP 200, public HTTP 200, and a target-change marker present in both local and public served content. The gate is fail-closed; `REAL_DEVICE_PREVIEW_GATE=PASS` and `USER_READY_URL=...` are required.

The preview identity includes PR number, short SHA, and purpose; the gate resolves the current PR HEAD directly from origin before allowing the URL.

For this repository, if LAN direct access has already failed in the same iPad environment and Cloudflare Quick Tunnel has succeeded, Quick Tunnel is the default route unless LAN behavior itself is what is being tested. After the human check, stop the dedicated server and tunnel so stale previews cannot be mistaken for the next target.

For the committed `ipad-quick-tunnel` REAL_DEVICE route, include the current Project Guard `ai-bind-<sha256>` marker exactly once in the Cloudflare Quick Tunnel process command line by using a `--logfile` path whose filename contains that marker. Keep the existing `tunnel --no-autoupdate --url ...` route; do not invent an unknown cloudflared option.
## Changes That Usually Need Real-Device UI Checks

- Handwriting
- Apple Pencil behavior
- Finger operation
- Touch or pointer handling
- Pinch zoom
- PDF or print behavior
- Calendar behavior
- Insurance / self-pay switching
- Clasp behavior
- Tooth number behavior
- Visible layout changes

## Important Protection Targets

The following are not permanently forbidden to change, but changes require checking `docs/design.md`, reviewing the impact area, and performing the necessary verification, including real-device checks when appropriate.

- `localStorage` persistence behavior
- Handwriting save structure
- PDF handling
- Clasp behavior
- Tooth numbers and tooth chart behavior
- Holiday judgment
- Surcharge judgment

## Repository-Local Git And Work Rules

These rules are repository-local. Where this section and the shared foundation's general Git safety principles differ, this section takes precedence for this repository.

- Do not force push, under any circumstances, in this repository. This is a repository-local rule that is stricter than the foundation's conditional allowance (force push permitted only with explicit permission): in this repository, force push is not permitted even with explicit permission.
- Use one branch for one purpose.

## Independent Third-Party Audit

Antigravity CLI / Gemini may be used as an independent third-party reviewer when the cost of overlooking an error is high. It is not required for every change.

Typical use cases include important design changes, broad-impact changes, security-sensitive changes, complex state or data consistency, database / transaction / migration related work if introduced in the future, and final independent review before a high-risk PR.

The primary implementation agent remains responsible for its own audit and tests. A third-party review does not replace `test-gate`, `final-pr-audit`, or human device verification.

Do not expose secrets, tokens, personal information, or production data to an external review process. Use only currently available tooling that does not create additional cost.

## Roles And Default Flow

- Do not change already-established automated flows, AI role assignments, or human-confirmation scope based on in-conversation guesses.
- Default roles for this repository:
  - Design, implementation and Git work on feature branches: Claude
  - Independent PR audit, and merge after explicit human approval: GPT
  - Business decisions, real-device UI/PDF judgment and merge approval: Human
- Default flow and merge conditions: see 「開発フロー（簡素版）」 above.
- High-risk operations (merge, deletion, direct changes to `main`, force push, etc.) require human confirmation as described in `AGENTS.md`. For force push specifically, the stricter rule in "Repository-Local Git And Work Rules" above applies in this repository: force push is not permitted even with confirmation.
- If a decision is NG, UNKNOWN, or not determinable, do not proceed on a guess. Stop and report.
- AI agents do not auto-update `AGENTS.md`, `AGENTS.local.md`, or `docs/learnings.md`. An AI may propose improvements; changes are applied only after human approval.

## Human Decision Boundary

- Technical correctness and safety must be assessed by the AI workflow, not delegated to the human merely as a formality.
- Before requesting human approval, the AI must complete the applicable technical checks: scope/diff review, specification consistency, tests, unintended-change review, Git state review, and risk assessment.
- Do not ask the human to approve code, Git state, tests, architecture, migrations, security, or other technical matters that require engineering knowledge unless there is no reliable way for the AI to determine them. If undeterminable, report `UNKNOWN` and explain why instead of converting uncertainty into a human approval request.
- Human confirmation should be limited to matters that genuinely require human judgment, especially:
  - whether the business intent and requested behavior are correct;
  - real-device look, feel, usability, and other perceptual judgments when applicable;
  - permission for high-risk or irreversible operations such as merge or deletion.
- A final audit report should lead with a plain-language result such as `PASS`, `NG`, or `UNKNOWN`, followed by only the human decisions that remain. Technical evidence may be included as supporting detail, but must not be presented as homework the human must understand before approving.
- When the technical audit is `PASS` and no real-device or business judgment remains, the human should normally be asked only whether to authorize the high-risk operation.

## Learning Gate

- AI must evaluate a learning candidate when any of the following occurs:
  - the user corrects the AI's process, safety judgment, role assignment, or explanation;
  - the same class of mistake, failed attempt, or avoidable confusion occurs more than once;
  - a new safety rule, reusable development rule, or reliable efficiency improvement is discovered;
  - the user cannot reasonably judge a technical risk because the explanation assumes engineering knowledge.
- Important candidates should be surfaced when discovered. At the end of a development session, surface at most 3 unresolved candidates.
- Each candidate must include: trigger condition, proposed learning, and reason it is worth retaining.
- Do not save, append, or promote a candidate automatically. Human approval is required before changing `docs/learnings.md`, `AGENTS.local.md`, or shared rules.
- Before asking a non-engineer to make a technical judgment, explain in plain language what could go wrong, whether work should stop now, and what decision is actually needed from the human.
- Do not turn ordinary one-off implementation details into permanent rules. Prefer reusable, generalizable lessons.

## Future Skills

The following skills are expected to be useful after they are introduced into `.agents/skills/`:

- `preflight-audit`
- `test-gate`
- `final-pr-audit`
- `post-merge-verification`
- `handoff`
- `manual-ui-smoke-test`

Until those skills exist in this repository or are available in the current environment, treat them as planned workflow names, not installed tools.

`migration-safety` is not part of the normal workflow for this repository. Reconsider it only if DB, schema migration, or migration-equivalent behavior is introduced.

## Local AI Handoff

- `.ai-handoff/` implements the `local-ai-handoff` skill from `ai-dev-foundation`. V1 scope is Claude Code ↔ Codex CLI only; the browser-based GPT continues to use the existing GitHub `[AI_HANDOFF]` PR-comment channel, and Gemini/Antigravity is an extension point only, not wired in.
- `.ai-handoff/runtime/` is **not git-tracked** in this repository. It is excluded via `.gitignore` (`.ai-handoff/runtime/`). Only `.ai-handoff/README.md` is tracked.
- Handoff messages must not contain secrets, tokens, personal information, or production data, and must not be used to route around this repository's existing human-confirmation requirements (real-device UI checks, high-risk operations, `AGENTS.md`'s Git safety rules).
- Actually invoking Codex CLI (via `detect-codex.ps1` and `codex exec`) is a repository operation like any other; it is not run unattended without the operator's awareness.
