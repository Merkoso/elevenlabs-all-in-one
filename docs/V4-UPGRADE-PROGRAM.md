# Local-first ElevenLabs Workbench · 0.2.0

16 December 2026 · [Quick start](../README.md) · [Русский](README.ru.md) · [V4 request](https://github.com/Merkoso/elevenlabs-all-in-one/issues/1)

This is the implementation record for the source update. It covers browser editing, storage, requests and recovery. No provider credits were used to certify this build. The provider tests use synthetic audio. Actual voice delivery, billing and a particular hosted deployment need separate verification.

## How to verify this version

Use a fresh checkout, Node 24 and a disposable browser profile. No ElevenLabs key is required. The fixture runs in a separate process, uses a temporary session secret and removes its test log on exit.

```sh
npm ci
npx playwright install chromium
npm run check
npm run lint
npm run test:ci
npm audit
```

The acceptance run used Node 24, Linux and headless Chromium. All 13 Node checks and 67 Playwright checks passed, including pure contracts, browser tests and the local mock provider. Production build, type checking and lint passed. npm reported zero known vulnerabilities at the time of this run. Audits change as advisories are published.

## Evidence and acceptance criteria

A direct request and reports about other products have different weight. External reports supplied test scenarios. We have no survey of the install base. The public [fork list](https://api.github.com/repos/Merkoso/elevenlabs-all-in-one/forks) was empty when checked. Private copies and independently published variants remain unknown.

### REQ-01 · Finish long scripts

[Short output](https://www.reddit.com/r/ElevenLabs/comments/1yggrns/text_to_speech_keeps_getting_cut_off/), [voice drift](https://www.reddit.com/r/ElevenLabs/comments/1wdyor3/how_to_keep_the_voice_consistent_for_long_scripts/) and [timeouts](https://community.make.com/t/timeout-limit-with-elevenlab-searching-for-a-workaround/41839) make chapter-sized retries expensive.

- [Splitter](../lib/longform.ts) preserves offsets, tags, Unicode and final punctuation. Select sentences for correction, paragraphs for narration, lines for scripts or smart grouping for longer material.
- [Queue](../lib/longform-queue.ts) checks job revision, current model, whole-segment input cap and credit estimate. It saves one response before advancing. Pause at a boundary and resume missing work. Consecutive jobs do not share context. [Stitching](https://elevenlabs.io/docs/eleven-api/guides/how-to/text-to-speech/request-stitching) uses recent compatible IDs or neighbor text. Reloading later can change available context.
- [Checks](../tests/longform.spec.ts) cover exact reconstruction, hard boundaries, partial success, stale IDs, changed settings and truncated alignment. Probable missing endings pause the queue. Missing or normalized alignment requires listening. The app cannot reliably detect missing spoken words from timing data alone.

### REQ-02 · Preserve paid output

[Missing audio after a charge](https://www.reddit.com/r/TextToSpeech/comments/1y088v5/elevenlabs_took_30000_credits_from_my_balance_and/) and [deleted files](https://www.reddit.com/r/ElevenLabs/comments/1paltqb/can_i_undelete_an_audio_file/) informed the failure paths.

- [Single renders](../lib/render-queue.ts) record intent before a paid request. Long form stores attempts in the job. A successful response saves audio and metadata together in [IndexedDB](../lib/client-db.ts). Voice changer batches keep each successful output separately.
- [History recovery](../app/actions/recover-history.ts) reads the most recent 30 results on demand. A known request ID must match. Approximate TTS recovery requires one candidate within the time window with the same text, voice and model. Key changes, an expired history window and zero retention can prevent recovery. A charge dispute belongs with the provider.
- [Browser checks](../tests/paid-flow.spec.ts) simulate a lost 503 response, reload, duplicate prevention, explicit recovery with one recorded submission, two conversions and enterprise logging disabled. [Transaction checks](../tests/storage-engine.spec.ts) simulate storage denial, last-moment aborts, stale revisions and migration. On a failed save, download before leaving. Long form also lets you retry the local write.

### REQ-03 · Repair one phrase and control timing

[Retake request](https://www.reddit.com/r/ElevenLabs/comments/1wip2xv/comment/pac6l1x/), [cost of one edit](https://www.reddit.com/r/ElevenLabs/comments/1iokk7k/how_can_i_make_changes_that_dont_eat_away_at/), [intonation](https://www.reddit.com/r/ElevenLabs/comments/1yig8ub/how_do_you_keep_eleven_v4_from_overacting_sad_or/) and [pauses inside paragraphs](https://www.reddit.com/r/ElevenLabs/comments/1ybd1r0/how_to_get_11labs_to_produce_longer_pauses/) drove separate controls.

- [Take editor](../components/longform-audio.tsx) preserves old text and audio, supports A/B, checks both joins, shows the waveform and timestamps, and supports trimming, approval and undo. For repeated names, supply a versioned [dictionary](https://elevenlabs.io/docs/eleven-api/guides/how-to/text-to-speech/pronunciation-dictionaries). Generation replaces a segment. Arbitrary words in an already mixed external recording cannot be resynthesized in place.
- Place silence on the original timeline. Each marker belongs to one take. Trimming past a marker skips it, restoring the boundary restores it. Choose a quiet boundary to avoid clicks. [Local mixing](../lib/longform-audio.ts) leaves original files untouched. An edited mono export differs from the original stereo source. [Assembly](../lib/assemble.ts) joins original clips in stereo.
- [Editor checks](../tests/longform-editor.spec.ts) restore an old project with four rates, compare takes, verify each join, and check a 3.4-second WAV. The PCM check compares samples around two inserted pauses and after removal. A three-sentence correction requires precisely four syntheses including the original three. An A/B listening test with a real narrator remains open.

### REQ-04 · Put limits on spend

[Cost reporting](https://github.com/elevenlabs/elevenlabs-js/issues/407) and [audiobook production](https://www.reddit.com/r/ElevenLabs/comments/1sf5n70/audiobook_creation_advice_via_elevenlabs/) motivated per-run estimates, actual request IDs, reported character cost, explicit unknowns and input caps.

- [Transport](../lib/model-transport.ts) refuses duplicate in-flight requests and caps concurrent work per key within a process. Browser locks coordinate cooperating tabs where available. Neither mechanism is an account-wide distributed limit. Set a hard quota on the provider key. Voice conversion is billed by duration.
- [Checks](../tests/models.spec.ts) exercise 401, 403, 429, 5xx, Retry-After, missing receipts, cancellation, unreadable bodies, timeouts and out-of-order results. Treat uncertain outcomes as possibly charged. Never auto-replay them.

### REQ-05 · Eleven v4 and older profiles

[Issue #1](https://github.com/Merkoso/elevenlabs-all-in-one/issues/1) requested v4. The [TTS changelog](https://elevenlabs.io/docs/changelog/2026/11/23), [dialogue release](https://elevenlabs.io/docs/changelog/2026/9/28) and [dialogue reference](https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert) inform separate limits.

- [Model registry](../lib/models.ts) and [request validation](../lib/model-requests.ts) combine documented defaults and the account catalog. New speech profiles start on v4, a saved v3 selection stays on v3. Turbo v4 TTS needs catalog confirmation. Dialogue starts on v3 and offers v4. Its conservative cap is 2,000 characters across 10 voices. Voice changer uses conversion models.
- [Dialogue checks](../tests/model-dialogue.spec.ts) and [contracts](../tests/models.spec.ts) inspect model IDs, controls, dictionary IDs, seed, limits, rate estimates and actual payloads sent to the fixture. The documented TTS maximum of 100,000 characters does not guarantee one successful response on a given proxy. Use chapters for long work. No live 100,000-character render was attempted.

### REQ-06 · Limit what leaves the machine

- New speech takes have no public audio route, shared audio directory, global server purge or shared fallback API key. [Session handling](../app/api/session/route.ts) checks origin and content type. The host processes credentials. The key stays in an encrypted HttpOnly cookie for up to 14 days. Removing the key leaves that browser's library intact. Use different profiles on shared machines.
- [Privacy tests](../tests/privacy.test.cjs) and [two-profile browser tests](../tests/privacy.spec.ts) check isolation, replacement, logout, stale-key refusal, redaction and denied redirects. The local pause test observes no external HTTP traffic or generation POST. No usage analytics were added. The npm scripts opt out of framework telemetry. Hosting logs and direct provider connections for preview and live conversations are separate boundaries.
- Remove old server artifacts under a verified retention policy. Rotating exposed credentials and purging old host caches are operator tasks. Deleting a tracked file cannot revoke credentials or remove previous copies.

### REQ-07 · Small screens and returning users

- [Mobile friction](https://www.reddit.com/r/ElevenLabs/comments/1x5uiim/ui_issues/) informed the editor-first mobile layout, settings shortcut, collapsed advanced controls, visible errors, keyless local editing and transfer from Expressive TTS into Long form.
- [Route and draft tests](../tests/local-storage.spec.ts) cover 360 and 1280 px, keyboard shortcuts, blank drafts, two-tab conflicts, quota denial, old theme and model settings. The six modes are Expressive TTS, Long form, Dialogue, Voice changer, Assembly and History. The sidebar also exposes transcription, standalone dialogue, effects, music and conversational AI. Their smoke checks verify loading, not live generations or a real microphone call.
- Desktop and mobile visual review found duplicate model selectors and a forced dark theme. The redundant selectors were removed and the saved theme is respected. No measured improvement in human task time is claimed.

### REQ-08 · Keep work portable and predictable in size

- [Storage & backup](../components/storage-panel.tsx) shows browser estimates, low-space warnings and selected cleanup. Links, stars, best takes and projects protect recordings from bulk space reclamation. No automatic purge or background cloud sync. Clearing browser data can still erase work.
- [Transfer checks](../tests/storage-transfer.spec.ts) exercise v1 JSON, v2 ZIP and project/workspace v3 ZIP, collisions, deduplication, separate profile application, CRC failures, unsafe paths and missing audio. The project keeps its saved assembly and references, including take edits. The unencrypted ZIP excludes API keys and standalone pending reminders. Keep a second copy away from the browser.
- [Limits](../README.md#storage-and-backups) bound archive and decoded data. Mixes are built one clip at a time. Blob URLs are released, long recording sessions are bounded, and history rows omit timing arrays until requested. A large archive still needs memory for verification. Split the work by project before hitting a limit.

### REQ-09 · Teach by example and follow up

The [English](../README.md) and [Russian](README.ru.md) guides walk through the same train announcement and its correction. The [six local SVGs](art/) show the selected words, changes in duration and the client/server boundary. Check the diagrams against the actual buttons after UI changes. Maintain the [MIT notice](../LICENSE) when distributing a fork.

Reply on the original issue with a version and tested scope after an authorized live check. The initial acknowledgment has already been sent. For unrelated discussions, respect community rules, disclose maintainership and share only tested steps that answer the actual question. Do not promise refunds, voice consistency or recovery of lost data. Avoid duplicate replies, unsolicited messages and bulk announcements.

## Alternatives reviewed

[Studio](https://elevenlabs.io/docs/help-center/product/studio/studio/can-i-regenerate-individual-words-in-studio) offers word-level regeneration. [Vox Batch](https://github.com/DemeSzabolcs/VoxBatch) and [Dialogue Director](https://github.com/chrischabot/dialog-editor) illustrate section and take workflows. [Chunker](https://github.com/kraigochieng/elevenlabs-tts-chunker) and [Run and Read](https://github.com/sergenes/runandread-audiobook) provide long-script examples. Those four repositories use MIT licenses. [elevenbatch](https://github.com/grossstadtmann/elevenbatch) documents a CSV workflow under Apache-2.0. This review used documentation. No third-party app was run or copied. We reused JSZip, Zod, IndexedDB and Web Audio. A lightweight SVG shows only the active waveform.

## Repeatable review cycle

1. Re-read the original request and the latest corrections. Map each scenario to a requirement above. Reopen any case that only has a button or a mockup.
2. Check official contracts, source and reproducible behavior. Label assumptions about accounts, cost and hosting. Keep provider reports separate from project issues.
3. For each change, trace data ownership, retained memory, potential extra charges, failed writes, other tabs and older readers. Keep originals and test a failed import before a valid restore.
4. Re-run the entire suite from a clean install. Recheck both guides against the visible UI. Record failures and repeat after fixes. The integrated run exposed a draft race, theme reset, mobile overflow and a one-frame resampling discrepancy. Regression cases cover all four.

## Deployment and next validation

- Before updating a working profile, save the old export and close old tabs. The database advances from v3 to v4. Old clients may refuse it. For rollback, retain a separate old profile with its original export. Preserve the upgraded database and export new work before switching software. Never wipe a workspace to downgrade.
- Verify the deployed title, no-store session endpoint and absence of the retired audio route. Confirm the host has a private session secret and does not capture request bodies. The old host may require manual deployment or configuration.
- With a fresh restricted key and a spending limit, try a short v4 sentence, then two dialogue lines. Confirm account availability, intelligibility, model ID, actual receipt, save, reload and original download. Test Turbo only when listed. Stop on any ambiguous response. Listen to both transitions around a middle edit. Verify a clean-profile import once more on the deployment.
- Outstanding validation includes Safari, Firefox, real mobile microphone permissions, extended memory profiling on low-RAM phones, live voice quality, independent fork compatibility and human usability sessions. Real-world survey size and performance gains remain unknown.
