# Local-first ElevenLabs Workbench

Turn a script into speech. Replace one sentence, compare takes and export a WAV in your browser.

**[Open app](https://elevenlabs-all-in-one.vercel.app)** · [Run locally](#run-locally) · [Русский](docs/README.ru.md) · [What changed in 0.2.0](docs/V4-UPGRADE-PROGRAM.md)

![A waveform for “The train leaves at six.” The departure time is highlighted.](docs/art/cover.svg)

## Your first take

**Use a host you trust.** The app server receives your [ElevenLabs API key](https://elevenlabs.io/app/settings/api-keys) and script. ElevenLabs may charge for generation. The public site may run an older version with different storage rules.

1. Open **Text to speech**. Choose **Set API Key**, paste your key and select **Save Changes**.
2. In **Expressive TTS**, choose a model and voice under **Model and voice**. On a phone, **Settings** above the editor jumps there.
3. Type `The train leaves at six.` in **Source Script**. Start with **1 Take** and choose **Generate Take**.
4. Listen and choose **Save File**. You can replay saved takes in **History**.

If the connection drops, [check for an existing recording](#recover-an-interrupted-request) before spending credits again.

## Replace one sentence

Suppose the train now leaves at seven. Start a script in **Long form** to give each sentence its own takes. If you already have text in Expressive TTS, choose **Send to Long form** to copy it over.

> Welcome aboard. The train leaves at six. Please take your seats.

1. If another script is open, choose **New script**. Paste the example into **Full text**, set **Split by** to **Sentences** and choose **Save & split**. This step uses no credits.
2. Choose a voice and model. Check **Input cap per run** and choose **Generate missing**. Review the confirmation before sending the three requests.
3. Select segment 2. Change `six` to `seven`, choose **Save edit**, then **Generate segment**. Only the edited sentence needs another request.
4. Use **A/B** to switch between takes. The one marked **in mix** will be exported. To switch back, choose **Use take** on the original. This also restores its wording.
5. In **Trim & pause**, try **Pause after** at 500 ms and choose **Apply timing**. In segment 2, use **Preview join · 1–2** and **Preview join · 2–3** to hear both transitions.
6. Listen for a clipped last word or an awkward pause. Mark reviewed takes with **Approve**, then **Export WAV**.

![Take B changes the time to seven. The longer second clip shifts clip 3 later without regenerating either neighbor.](docs/art/takes.svg)

Comparisons, timing edits and WAV export run locally. **Original** downloads the untouched clip. **Original text & script options** lets you download either version of the script.

### Add a pause inside a recording

Select the take in the mix. Pause playback and click a quiet spot on the waveform. Open **Insert silence**, enter a length in milliseconds and click **Insert at**. Try 1,000 ms for one second. Choose **Preview edited take** to listen, then **Remove** to undo a pause. The upper player always plays the original. You can place 50 pauses of up to a minute each per take. A marker outside the trim stays saved and is skipped during export.

### Other ways to work

- **Dialogue** lets you assign a voice to each line, then render the conversation with **Mix Dialogue**.
- **Voice changer** sends a recording to ElevenLabs when you choose **Convert Voice**. A batch produces separate files.
- **Assembly** joins saved clips from different takes or scripts. Choose **Add** for each clip, arrange the queue and select **Merge & Download WAV File**. With one project selected, use **Save sequence** to keep its clip order and pause in the project ZIP. **Open saved** recalls the sequence.
- **History** lets you search recordings by text, voice, model or request ID. Switching API keys in the same browser profile leaves the library in place.

The sidebar also opens transcription, sound effects, music and conversational AI. Their permissions, costs and storage behavior can differ from the speech workbench.

## Recover an interrupted request

- **Audio plays but the save failed.** Download the audio before closing or reloading the tab. In **Long form**, use **Retry local save** once you have freed space. This makes no new generation request.
- **The request status is unclear.** Check other tabs first. Look for **Check provider history** on the affected long-form segment or **Check ElevenLabs history** under **Unconfirmed requests**. Both read existing results using your current key. Use the original account. **Dismiss** only removes the local reminder.
- **A segment says Check ending.** Listen to the last few words against the script. Timing data can flag a possible cutoff. Numbers, tags and missing timestamps make that check inconclusive.
- **The queue stopped.** Resolve the flagged request and wait out any rate limit. Review your voice, model and input cap before resuming. **Generate missing** skips selected takes and unresolved requests.

## Move a workspace

Your browser keeps recordings, scripts and settings separately for each site and browser profile. Even a different localhost port opens a different workspace. Private windows, clearing site data and storage pressure can erase local work.

1. On the original site, open **Storage & backup** and choose **Export workspace**. For one project, select it and choose **Export project**.
2. In the new browser or on the new site, choose **Import backup**. Check the preview and select **Merge backup**. Matching records are skipped. Conflicting recordings become separate copies.
3. If you also want the imported drafts and preferences, close other Workbench tabs and choose **Apply profile**. This saves your current settings, replaces the included fields and reloads the tab.
4. Play a recording and open a saved job in the destination before removing anything from the original profile.

**The ZIP is unencrypted.** It can contain scripts, voice names and IDs, audio, jobs and request metadata. A full export also includes saved settings and drafts. The key cookie and reminders for individual pending requests stay in the original browser. Download final audio separately.

## Run locally

Use Git, Node.js 24 and npm. Run these commands in a terminal.

```sh
git clone https://github.com/Merkoso/elevenlabs-all-in-one.git
cd elevenlabs-all-in-one
npm ci
npm run setup
npm run dev
```

Open [localhost:3000](http://localhost:3000) or the address printed by Next.js. On later visits, run `npm run dev` in the same folder. Speech generation still requires a connection to ElevenLabs.

## How speech requests work

![Text passes from your browser through the app server to ElevenLabs. Audio returns through that server.](docs/art/route.svg)

- **Browser.** IndexedDB holds recordings, projects, voice references and long-form jobs. Local storage holds editor preferences, drafts and pending request details. People sharing the same browser profile can see the same work.
- **App server.** Next.js handles your key, sends the generation request and returns audio to the browser. The speech workbench does not write new takes to a server audio directory.
- **ElevenLabs.** The provider receives the request content and credentials. Its retention settings apply independently.

No usage analytics are added by the app. The npm launch scripts opt out of Next.js CLI telemetry. A hosting provider may keep network logs. Self-host if your material is private.

Voice previews and live agent sessions can connect directly from the browser. **Conversational AI** uses WebRTC and microphone input. The [bundled SDK](package-lock.json) identifies its type and version to the provider and may load a sample-rate converter from jsDelivr on browsers without native sample-rate controls.

The [session code](lib/server/api-key.ts) stores the key in an encrypted `HttpOnly` cookie with a 14-day lifetime, `SameSite=Strict` and `Secure` in production. **API Key Set** confirms that the session has a key. Check its permissions if the catalog fails to load. **Remove API Key** clears the cookie. Local recordings remain. Revoke a compromised key in ElevenLabs.

### Models and costs

The [model registry](lib/models.ts) combines app defaults with model details returned for your key. A model in the menu does not guarantee access for a given account, voice or format. Start with one short sentence before committing a chapter.

- **Speech.** Fresh profiles start with Eleven v4. A saved v3 selection stays on v3. The app also recognizes Multilingual v2, Flash and Turbo and offers v4 Turbo only when returned for your key. The [request builder](lib/model-requests.ts) omits speed on v3 and v4.
- **Dialogue.** The app starts on v3 and also offers v4. It [limits one request](https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert) to ten distinct voices and at most 2,000 characters across all lines. A smaller model limit takes precedence.
- **Recovery.** [History lookup](app/actions/recover-history.ts) requires history read access. It searches the latest 30 entries. A known request ID must match. Without it, a TTS result must match text, voice, model and a short time window. Missing or ambiguous matches need manual review.

**Credit limit** checks the estimate for a run in Expressive TTS, Dialogue and Long form. Estimates use Unicode code points and available model rates. Actual charges can differ. You can also set a [quota on the key itself](https://elevenlabs.io/docs/api-reference/authentication).

In Long form, **Input cap per run** limits the amount of script text. It counts UTF-16 code units, so some emoji count as two or more. Check **Request log** for reported costs and request IDs. Missing costs are unknown. Each new take or generation retry is a separate request.

### Advanced settings

Open **Advanced · Seed, language & output** below the voice list. Available controls vary with the model.

- Use **Sampling Seed** to compare settings with a fixed starting value. Locking it limits Expressive TTS to one take. Keep the actual audio if you need an exact copy.
- Under **Pronunciation dictionary**, enter both the dictionary ID and its version ID. Test one occurrence of the name before generating an entire script.
- For long-form editing use MP3 or WAV in **Output Quality**. **Generate Character Alignment** is on by default for supported models. When timings are available, **Seek by timestamp** jumps into a take and **Timing JSON** downloads alignment data.
- **Enterprise zero retention** in the speech workbench requests [`enable_logging=false`](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) for eligible accounts. This disables provider history recovery and request-ID stitching for that generation. Your browser still saves local work. Check this setting on each new device before sending. The option applies to workbench speech and dialogue, not every tool in the sidebar.

### Long-form internals

- [Splitting](lib/longform.ts) keeps offsets into the original script. Smart mode groups text, while sentence, line and paragraph modes let you choose finer boundaries. Review abbreviations and speaker changes before sending. The editor limits a job to 100,000 UTF-16 units, 500 segments and 1,000 takes. Segments are capped at 2,000 units or the model limit, whichever is smaller.
- [The queue](lib/longform-queue.ts) records each attempt before submission and saves the result with the updated job. For continuity it can send neighboring text or, where supported, request IDs less than two hours old from the same voice and model. Keep the tab open during generation. **Pause after this** lets the current request finish.
- [Long-form export](lib/longform-audio.ts) mixes down to mono, 44.1 kHz, 16-bit PCM. [Assembly](lib/assemble.ts) uses the original clips and outputs stereo. For edits made in Long form, export there. Both paths accept decodable clips up to 24 MiB and ten minutes each. If output would exceed 96 MiB (about 19 minutes mono), use **Export range** in Long form or a shorter Assembly queue.

### Storage and backups

[Storage & backup](components/storage-panel.tsx) shows an estimated quota where available. To free space, make a backup first. In **Free up space**, check the clips to remove and choose **Delete selected**. The [database](lib/client-db.ts) protects starred takes, best takes and recordings tied to a project or job from this cleanup. That protection cannot prevent browser eviction.

[Backup import](lib/portable.ts) accepts original Workbench ZIP files (versions 2 and 3) and legacy JSON (version 1). Keep the original ZIP intact. Recompressing it can make it unreadable. The [limits](lib/portable-zip.ts) are 10,000 recordings, 512 MiB for ZIP, 32 MiB for its metadata and 64 MiB for legacy JSON. If an old voice conversion batch stored temporary links without audio bytes, import can recover only its metadata.

### Deploy or upgrade

- `npm run setup` creates a private `.env.local` on a fresh checkout. It leaves existing configuration alone. For manual setup, set `IRON_SESSION_SECRET_KEY` to a random secret of at least 32 characters, for example the output of `openssl rand -hex 32`. Keep it consistent across replicas. Rotating it invalidates existing sessions. See [.env.example](.env.example).
- Build with `npm run build` and serve with `npm run start` behind HTTPS. Use a separate key per user. This version ignores `ELEVENLABS_API_KEY` as a shared server credential.
- Set `NEXT_TELEMETRY_DISABLED=1` when invoking Next.js outside the launch scripts. Use a dedicated hostname and restrict access. [Cookies can cross ports](https://www.rfc-editor.org/rfc/rfc6265.html#section-8.5) on the same host even when the workspaces are separate. Preserve the original `Host` and `Origin` headers for [key submission](app/api/session/route.ts). Keep cookies and request bodies out of logs.
- [Server actions](next.config.ts) accept up to 64 MiB per request. Hosts can impose smaller limits, timeouts and response size caps. A single large WAV can exceed them even when the script fits the model. For long scripts, use **Long form** on a host you control.
- Before upgrading, export from the previous version and close older tabs. The database upgrade adds stores to the existing profile. For rollback, keep the old export and use a separate browser profile with the previous version. An older client may be unable to open the upgraded database.
- Older deployments may still have files in `data/audio` or cached responses from `/api/audio`. Isolate those files, purge old public caches and return recordings only to verified owners. Removing the route does not erase existing copies.

### Development checks

From a checkout with dependencies installed by `npm ci`, run the automated checks with synthetic data.

```sh
npx playwright install chromium
npm run test:ci
```

Use `npm run check`, `npm run lint` and `npm run unit` for individual checks. See the [Playwright configuration](playwright.config.ts) and [provider fixture](tests/provider-fixture.cjs). Mocked responses exercise the workflow without proving model access, pronunciation quality or actual charges.

## License

[MIT](LICENSE) © 2026 Merkoso. Fork it, customize it and redistribute it with the original copyright and permission notice.
