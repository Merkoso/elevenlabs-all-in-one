# Local-first ElevenLabs Workbench — V4 upgrade program

Status: initial discovery and untested prototype, 2026-12-16. Issue: https://github.com/Merkoso/elevenlabs-all-in-one/issues/1. Do not merge or claim release readiness until all gates pass.

## Mission
Upgrade existing product, not just model dropdown. Preserve BYOK, local data ownership, self-hosting, existing profiles, exports and forks. No mandatory account, telemetry or central database. Distinguish remote ElevenLabs inference from browser storage and optional trusted proxy. No unapproved paid calls, automatic paid retries or destructive migrations.

## Evidence and traceability
Maintain one record per requirement: source URL, date, exact problem, independent corroboration, affected workflow, competing solutions, license, proposed implementation, edge cases, tests, observed results, residual gaps, release note, and appropriate follow-up. Distinguish direct project feedback from provider complaints and hypotheses. Never infer mass demand from isolated posts. First direct source is issue #1. Reddit findings from initial discovery (truncation, lost results, correction) require permalink capture and independent validation before public claims. Search public forks, compare each merge base and licenses; fork listing connector unavailable, not evidence of no forks. Compare official Studio, open-source competitors and existing libraries before inventing. Read both existing V3 handoff specs and all routes.

## REQ-01 Long form and truncation
Baseline real failures; model-aware segmentation preserving exact source offsets, multilingual punctuation and tags, per-segment status, resumable queue, continuity using supported context/stitching, probable truncation detection using alignment when available and user review otherwise, editable joins, no automatic paid repair. Tests: long Unicode, incomplete audio, interrupted job, unsupported alignment, expired stitch IDs, restart, exact reconstruction, human listening comparisons.

## REQ-02 Preserve paid results
Atomic IndexedDB audio+metadata commits; persist job state before submit, commit each result as it arrives, distinguish submitted/received/saved/unknown outcomes. Recover interrupted jobs from provider history only where available and authorized, without resubmitting automatically. Explicit quota warnings, backup/restore, non-destructive schema migration, protected starred/project assets, multi-tab collision tests, storage denial and reload tests. Never claim loss-proof storage when browser eviction or provider/network failures remain possible.

## REQ-03 Surgical correction
Non-destructive segment and take versions; selection by sentence/segment, local waveform and alignment where supported, pronunciation dictionary where supported, compare/preview replacement and joins, local assembly/export, undo, retained original, no cost for local edits. Test replacement of middle/edge segments, duration changes, mismatched sample rates, dialogue, multilingual text, export integrity. Prefer proven audio libraries with compatible license over rewriting DSP.

## REQ-04 Cost and reliability
Estimate per model/plan when documented; label uncertainty, record provider-reported character cost and request ID, cap concurrency and batch budget, prevent duplicate submissions, preserve partial successes, honor rate limits, explicit user-approved retry for ambiguous billable failures. Tests for 401/403/429/5xx, timeout before/after submit, offline, cancellation, out-of-order results, missing cost header and multi-tab.

## REQ-05 Model capabilities and V4
Verify exact model IDs, endpoint support, account availability, settings, language, tags, voice compatibility, seed, alignment, output formats, continuity, dictionaries and pricing against official docs and authorized minimal live tests. Sources: https://elevenlabs.io/docs/overview/models ; https://elevenlabs.io/docs/api-reference/models/list ; https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert/ . Resolve conflicting length limits rather than hardcode. Use one typed capability registry across UI, requests, validation, legacy prompts and chunking. Unknown capabilities are explicit; no silent model switches or spending changes. Initial branch edits are hypotheses until validated. Preserve old models. Test boundaries and actual request payloads with mocks; no paid traffic without authorized key/budget.

## REQ-06 Privacy and security release blockers
Confirmed source findings: README claims no backend/storage, yet server actions use encrypted cookie and server proxy; workbench writes audio/alignment to disk; audio route has public immutable cache and no visible session authorization; manage-audio exports global cache clearing; direct workbench actions fall back to environment key without the same restrictions as SDK helper; client DB pruning can delete starred items under hard cap. Audit exploitability and all callers without accessing other users' data. Establish public BYOK with no default server retention or shared key, explicit authenticated team mode if needed, private no-store responses, ownership checks or removal of server cache paths after migration, no sensitive logs, explicit retention and deletion. Check cookies, headers, dependency audit, host trust, client secret handling, file paths, cross-session isolation. Test two users, key absence, environment key in public deployment, cache, migration and export before release.

## REQ-07 Whole-project usability
Inventory expressive, chunking, dialogue, voice-to-voice, assembly, history, STT, SFX, music and conversational AI. Baseline screenshots, tasks, errors, keyboard/accessibility, desktop/mobile, fresh/existing profiles, slow network, multi-tab. Main TTS page exceeds 6000 lines; extract bounded components and pure functions incrementally after tests, not wholesale rewrite. Optimize first generation, take comparison, history search, batch recovery and discoverability. Keep advanced controls progressively disclosed. Compare before/after task success and time.

## Execution and independent verification
1. Double read request: map each user instruction to requirement and test; review original request again at every milestone.
2. Evidence before invention: record source, reproduce and compare alternatives before choosing; mark assumptions; require official API evidence and live contract checks before claiming model support.
3. Second order impact: review regressions in billing, storage, privacy, compatibility, accessibility, performance and maintainability; rollback and migration strategy.
4. Don't trust completeness: independently re-inventory routes and requirements, adversarially test failures, compare implementation against source and acceptance tests; reopen gaps. Repeat fix -> test -> independent review -> retest until no release blockers. These are operational checklists, not claims that separate installed skills or agents were invoked.
5. Every milestone produces commit SHA, changed files, reproducible commands, test logs, pass/fail/blocked status, evidence links and unresolved issues. Never equate code written with tested.
6. Run npm ci, typecheck, lint (repair script if needed), build, Playwright and targeted unit/contract tests; mocked CI without secrets; live tests only authorized. Verify deployed preview with fresh and existing browser profiles, rollback drill, final diff and privacy review. Keep master unchanged until acceptance.

## User feedback closure / ethical outreach
After verified release, reply to issue #1 with actual changelog and link. For each relevant public discussion, review community rules, context and recency; reply only if the feature directly solves that person's problem, transparently disclose maintainer relationship, describe limits, link exact feature or release if permitted. No bulk replies, unsolicited DMs, repeated messages or promotional copy; no claim that users were heard unless implementation is tested. Invite feedback rather than demand engagement. Maintain private outreach ledger with URL, requirement, release evidence, eligibility and status; avoid collecting personal data. No outreach beyond issue #1 has been authorized as a specific send action at this point; prepare contextual drafts and verify rules first.

## Release gates
All requirements mapped to evidence and passed tests or explicitly deferred with reason; privacy and billing blockers resolved; no regression for existing users; model support verified; build/typecheck/CI pass; tested migration and rollback; accurate README and changelog; no unverified marketing claims. Initial comment on issue #1 already published. No completed release yet.
