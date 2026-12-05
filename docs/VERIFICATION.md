# Development build verification

Recorded December 2, 2026 ET. Base revision `18b5e5295a53b8d7d759938c840bca7bfc34520b`. Implementation began with `35cf7b3` and `1d08d92` on `build/application-agent`. Use Git history for the exact final source revision and the build output for its manifest and checksum.

## Reproduction

| Check | Command | Observed result |
| --- | --- | --- |
| Historical baseline | `node --test prototype/core.test.mjs` | 5 passed |
| Historical browser baseline | `AA_TEST_PROTOTYPE=1 pnpm exec playwright test tests/e2e/extension.spec.ts` | 1 passed with bundled Chromium. System Chromium timed out loading the unpacked extension. |
| Locked workspace | `pnpm install --frozen-lockfile` | Passed with Node 24.22.3 and pnpm 11.25.0 |
| Versions and quality | `pnpm lint`, `pnpm typecheck`, `pnpm --filter @application-agent/contracts schema:check` | Passed |
| JavaScript and TypeScript | `pnpm test` | 5 baseline and 332 Vitest cases passed on the integrated build |
| Python health, contracts and provider | `cd apps/api && uv sync --locked && uv run --locked pytest` | 108 passed, including 29 mocked drafting tests |
| Loopback health and Compose | Local Uvicorn health smoke, `docker compose config -q` and `docker compose -p application-agent-aa002 up -d --wait` | Health returned HTTP 200. Isolated PostgreSQL reached healthy and `SELECT 1` returned 1. Test services were shut down. |
| Browser build and lifecycle | `pnpm build && pnpm test:e2e` | 8 passed on the integrated build, including the applicant lifecycle and same-origin frame test |
| Dependency advisories | `pnpm audit --audit-level high --json` | 0 high or critical, 6 moderate, 1 low after upgrading the affected dependencies |
| Browser package | `python3 scripts/package-extension.py` | Seven-file MV3 ZIP passed integrity validation. Two independent packaging passes were byte-identical. SHA-256 `6524ca874e70304b184576fbb7ea0bbf8b50172c16a868e453bce7093f06bf1d`. |

The lifecycle fixture uses a copy of the build with permission limited to a local synthetic origin and opens the panel as an extension tab. Real toolbar activation and production origin consent remain separate checks. The browser uses trusted synthetic documents and an automated dialogue driver. No provider API billing or live ATS calls were involved.

## Task evidence

| Task | Evidence and coverage |
| --- | --- |
| AA-001/003 | WXT production build, strict React/TypeScript, local lint, Vitest and Chromium migration smoke. A fresh detached worktree built with a frozen lockfile. Both hosted jobs and the upload succeeded in [Actions run 47056863501](https://github.com/Azrkiel/Application-Agent/actions/runs/47056863501) after pinning the extension job to Ubuntu 24.04. |
| AA-002/004 | Python scaffold and health smoke. Nine strict versioned record schemas generated from Zod, shared fixture roundtrips with Pydantic, unknown version and reversed-span rejection. |
| AA-010–015 | IndexedDB restart, stale-write rollback, owner isolation, conflict/expiry safeguards, story completeness, confirmed application/global answers, fact correction, backup corruption and encrypted restore. A v1 plaintext migration can be explicitly accepted. Duplicate-owner restore creates a separately encrypted owner-isolated copy on explicit confirmation. It retains evidence references and scopes. The original vault is preserved. |
| AA-020–024 | Multi-column/multipage PDF, scans without text, DOCX including tables, UTF-8 text and Markdown, bounded worker timeout, original bytes, literal locators, and SHA-256 deduplication. The integration test confirms PDF excerpts and imports an applicant-authored essay. Interview domain tests cover skip/decline/resume and expiry. |
| AA-030–035 | Offline provider, user-reviewed ChatGPT prompt, schema-bound paste, unsupported claim rejection, authorized optional loopback API with mocked upstream, one blocking clarification and review. Applicant approval remains required for fill. |
| AA-040–046 | Local MV3 fixtures for safe native controls, protected and existing fields, dynamic mutation rejection, document identity, programmatic native events, readback and no submission. Open shadow controls are scoped to their original host. A Chromium fixture verifies same-origin frame selection, foreign frame exclusion and rejection after reload. URL-only ATS detection passed 23 route tests. |
| AA-050–054 | Supplied writing skill packaged for explicit handoff, authentic samples separately consented, exact evidence drafts, word/character limits, motivation abstention, and an approved written artifact stored separately from facts and samples. |
| AA-060–064 | Role-fit statuses and conservative bullet edits, unchanged bullets, evidence and confirmed gaps, review pack, actual selectable-text PDF and DOCX. Test exports roundtrip against approved content through PDF.js and independent Open XML parsing. |
| AA-070–074 | Browser CSP, encrypted vault and backups, dependency scan, untrusted-text handling, validated model envelopes, timeout/cancel/429 tests, release corpus, ZIP generator and install/privacy instructions. |

## Frozen synthetic evaluation

- Generic resolver corpus `apps/extension/src/evaluation.test.ts` contains 132 labeled examples. All 61 supported examples matched exact expected value and provenance. All 71 expected abstentions withheld a value and evidence, including 25 manual, 10 existing and 36 unknown/conflict cases. Resolver accuracy is distinct from browser fill performance.
- Draft corpus `packages/agent-core/fixtures/draft-evaluation.v1.json` contains 82 labeled cases. All 12 factual drafts passed, all 8 unknown cases abstained, and all 62 adversarial cases were rejected. Each accepted draft uses whole confirmed excerpts and exact revisioned citations. The corpus tests a trusted packet and lexical/exact grounding. Human entailment and broader narrative quality remain unmeasured.
- Role-fit corpus `packages/resume/src/role-fit.eval.test.ts` passed 24 of 24 curated cases. The package passed 31 tests including actual document extraction parity.
- Retrieval fixture `packages/agent-core/src/retrieval.eval.test.ts` found all 20 labeled eligible records in the top five for controlled lexical queries. See the continuation results for typed experience search and the 10,000-fact timing fixture. Wider retrieval evaluation on authorized real postings is pending.
- Chromium fixtures observed zero unintended writes, submissions, or scope leakage in the exercised scenarios. Release-wide accuracy and performance benchmarks across real ATS pages remain open.

## Release gates still open

| Requirement | Current limit and exact unblock condition |
| --- | --- |
| Knowledge base and migration | Storage encrypts a versioned vault as one atomic record. The onboarding and story bank use confirmed facts. Typed experience records link revisioned, explicitly confirmed facts without broadening scope. Same-owner backup reconciliation checks exact source citations and vault freshness. Typed experience search filters evidence before returning results. Broader corrective editing and connecting typed records to additional deterministic field types remain open. |
| Browser and accessibility | Native text, textarea, simple selects, radio groups, and a single optional checkbox are supported. Ambiguous comboboxes, contenteditable, multi-option checkboxes, closed shadow roots, cross-origin frames and file inputs require manual work. The panel automatically refreshes an authorized application and retains approval for unchanged controls with exact proposals. File assistance opens the résumé export workflow, and the applicant selects the file on the page. ATS-specific fixtures, broader rich-control support, real toolbar consent and full keyboard and screen-reader coverage remain open. |
| Writing and interviewing | The panel shows observed features of an applicant-approved sample, accepts session style notes for manual handoff, and validates excerpt selection and ordering before approval. Interview packs support explicit selection of scoped stories. Persistent applicant-configurable style preferences, broader long-form drafting and human review of prose and voice remain open. |
| ATS and provider | Supply authorized ATS test pages/accounts and explicit permission to scan and enter synthetic values. Supply a separately authorized OpenAI API key and approved billing budget to exercise the live loopback workflow. Keep every test application unsubmitted. |
| Distribution and measurement | Verify hosted CI for the published head, audit all dependencies for the release, measure browser fill and timing on wider fixtures, complete manual security and accessibility review, and obtain authorization for any store listing or public deployment. |

Use the documented development build and synthetic fixtures for further testing. The checkboxes in the ledger track individual acceptance, while the milestones depend on all their exit criteria.

The locked Python runtime dependency list was audited with `pip-audit 2.10.0`. It reported no known vulnerabilities. A targeted secret pattern scan of tracked source found no matching keys or tokens.

## December 3 continuation

Local lint, strict TypeScript, production build, and the combined synthetic suite passed. The combined suite ran 5 prototype, 338 Vitest, and 9 Chromium tests. Chromium now verifies that an experience retains its imported source, that a duplicate backup restores to a second owner-isolated vault, and that a newly added form field appears after refresh without changing the exact unchanged approval. The local packaged ZIP passed archive validation. SHA-256 `b806fab1238bdb78e64eb8337a6e4d4430a2552ecc06c6d8e5d77616a440c6b8`.

## December 3 follow-up

Baseline `e1005657e83895517a41e8d680f2ef7212fc10a5` reproduced with 5 prototype, 338 Vitest, 108 pytest and 9 Chromium tests. Its exact [hosted run](https://github.com/Azrkiel/Application-Agent/actions/runs/47058002154) passed both jobs and uploaded the [Chrome package](https://github.com/Azrkiel/Application-Agent/actions/runs/47058002154/artifacts/15695109724).

### Integrated verification

Tested product revision `2da1e03d4a360f8c672cc22230486b293732a15b` on Node 24.22.3, pnpm 11.25.0, Python 3.12.14 and uv 0.13.9.

| Check | Command | Observed result |
| --- | --- | --- |
| Lockfile and quality | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @application-agent/contracts schema:check` | All passed. |
| Prototype and workspace | `pnpm test` | 5 prototype tests and 354 Vitest tests across 18 files passed. |
| Python | `cd apps/api && uv sync --locked && uv run --locked pytest` | 108 tests passed, including the mocked provider. The follow-up product changes did not touch API files. |
| Packaged browser | `pnpm build && pnpm exec playwright install chromium && pnpm test:e2e` | All 13 synthetic Chromium tests passed. WXT reported an oversized-chunk warning and removed two unrecognized Zod pure annotations. |
| Chrome ZIP | `python3 scripts/package-extension.py && unzip -t dist/application-agent-chrome.zip` | Seven entries, including the root MV3 manifest. Local SHA-256 `1933750299defdce623c8954432e1d082e690ac369b9d9084e8b0e3820ddab58`. |
| Dependency and secret checks | `pnpm audit --audit-level high --json` and `uvx --from pip-audit==2.10.0 pip-audit --no-deps --disable-pip -r <locked-runtime-requirements>` | Node reported 0 high, 0 critical, 6 moderate and 1 low. Python reported no known vulnerabilities. An `rg -il` targeted pattern scan over source and fixtures found no OpenAI project-key, GitHub token, or private-key pattern. |
| Independent review AA-VERIFY-001 | `pnpm exec vitest run packages/agent-core/src packages/memory/src packages/resume/src apps/extension/src/fact-reuse.test.ts apps/extension/src/voice-profile.test.ts` at `662ed93` and `pnpm exec vitest run apps/extension/src/{detection-background,fact-reuse,vault,ats}.test.ts packages/agent-core/src/index.test.ts` at `2463099` | 130 and 35 targeted tests passed. Reviewed scope and source references, stale approvals, frame bindings, and the absence of upload or submit capability in the new paths. The lead fixed pending scope choice retention across SPA navigation and broadened recognition of common motivation prompts, then reran the combined suite. |

The packaged manifest declares `activeTab`, `scripting`, `storage`, and `sidePanel`, with loopback and ATS host access optional. Its extension-page CSP uses packaged scripts and workers, permits only self and loopback connections, and disables object embedding. This check covered the built manifest.

### Ledger evidence

- **AA-014.** Same-owner reconciliation displays current and backup versions, including reuse decisions. The applicant selects eligible backup records. Tests cover duplicate restore, malformed or wrong-passphrase rejection, competing edits, remembered deletion, stale previews, cancellations, exact fact and source references, owner isolation and restart. Repairs that cannot preserve evidence references fail atomically. Backup-only records need explicit selection because an older physical deletion cannot be inferred from absence. Separate-copy restore remains available.
- **AA-043.** Automatic read-only rescan handles added, removed and replaced fields, app route changes, same-origin frame refresh and previously empty frames. Chromium verifies stable approvals for unchanged fields, invalidation after edits and route round trips, preservation of applicant-entered input, and failure before writing to stale, replaced or foreign targets.
- **AA-045.** Open shadow roots and visible permitted same-origin frames have isolated identities. The fixture excludes foreign frames and closed shadow roots. An applicant can open the export controls from a résumé file field using the keyboard and manually select the generated PDF on the fixture. The file stays empty through scan, export navigation and download. The fixture observed zero submission.
- **AA-046.** 23 route checks and three mocked Chrome worker tests cover exact opt-in origin handling, final and partial revocation, listener and badge cleanup, and absence of site content access. Chrome's actual permission prompt and toolbar wakeup remain separate from these mocks.
- **AA-062.** Up to three applicant-selected stories appear in the interview pack with exact revisioned factual evidence. Incomplete parts stay visible, story-only details are omitted, and the ATS résumé contains no story section. The Chromium lifecycle verifies text, PDF and DOCX export and revokes approval when the selection changes.
- **Partial AA-012, AA-023, AA-041, AA-050–053, AA-072–074.** Reuse editing preserves citations, advances the fact revision, and cannot carry an unsubmitted choice to another SPA application. Typed experience search rejects expired, conflicting, stale, and foreign evidence. Label extraction excludes nested select options and textarea values from the accessible name. The writing UI previews text measurements and applicant corrections, composes only confirmed excerpts, and binds recognized motivation to the application. These checks leave broader field routing, prose generation, manual accessibility and release coverage open.

### Measurements and limits

AMD EPYC 9V74, three virtual CPUs, Linux x86-64 and bundled Playwright Chromium 145.0.7632.6. Each latency check uses five warmups and 30 measured iterations.

- Packaged bridge scan p95 **6.20 ms** against **1,000 ms** on 100 synthetic controls. This measures the bridge in Chromium and excludes browser extension messaging and panel rendering.
- Local packet lookup p95 **88.48 ms** against **200 ms** on 10,000 confirmed synthetic facts. All 35 iterations returned the labeled first match, including warmups. This measures synchronous in-memory retrieval, with vault decryption and provider calls outside the timed interval.
- Browser bridge produced **80/80** correct native writes after test-issued approval, rejected **10/10** protected attempts, left **10/10** unapproved controls untouched, and observed **0** submissions. Actual approval gating, isolated injection and no-write refresh are exercised separately via the extension panel fixtures. No per-ATS accuracy estimate is available.
- Failed intermediate checks were retained in local logs. Initial workspace typecheck found missing `canonicalKey` in the new benchmark. The first expanded browser fixture exposed select-label option text and an old test harness bound to its initial URL. Adding the benchmark key, fixing nested labels, and pinning the lifecycle harness to the exact tab ID and observable SPA step resolved the failures. Worker retries also resolved fixture port contention. Targeted motivation tests exposed conflicts from legacy global motives and reuse gaps in common wording. Filtering scope before ranking and widening the matcher resolved the reproduced cases.

Pending evidence includes actual toolbar and permission flows, authorized ATS pages and per-platform fixtures, an authorized live API run, a full keyboard and screen-reader pass, human claim entailment and voice evaluation, and signed distribution and store review. No live test values were entered and no paid provider or deployment was used.

Both hosted jobs passed for exact product revision `2da1e03d4a360f8c672cc22230486b293732a15b`. The direct CLI download hit HTTP 403 on the temporary GitHub storage redirect. The GitHub connector downloaded the artifact, and the outer archive SHA-256 matched GitHub's reported digest `d9fb26dd47b611d27065b8e63fefbc1d1f46038e209ccae549fb8bfd4a6a0082`. The inner Chrome ZIP passed `unzip -t` and matched the local SHA-256 above byte for byte. A second local packaging run also matched. [Actions run 47064915806](https://github.com/Azrkiel/Application-Agent/actions/runs/47064915806) · [Chrome ZIP artifact](https://github.com/Azrkiel/Application-Agent/actions/runs/47064915806/artifacts/15698058391)

### Protected accessible labels follow-up

The reviewer reproduced a packaged-browser regression in `2da1e03`. Splitting a nested `aria-labelledby` label across inline markup could turn “Passport” into “Pass port” and miss the protected classification. Revision `a6eacbd1763e1cba6f3b641620bd7af86615e212` preserves inline adjacency and independently checks the raw referenced label text. The reviewer reran the original fixture on a separate localhost port. Chromium identified the field as Passport, rejected the direct fill and left it empty. The regular Chromium suite now covers this case and a nested work-authorization label.

The locked install, lint, typecheck, schema check, build, 5 prototype, 354 Vitest, 108 pytest and 14 Chromium tests passed again. The 100-control scan p95 was 5.70 ms. The native fill fixture still passed all supported and protected cases. The updated seven-entry package passed `unzip -t` with local SHA-256 `7abe9d054568b0e0dfa59c6f5122a0c361208d2a69f65d0294105ebee56e01f4`. The artifact for this follow-up includes the protected-label fix.

Both hosted jobs passed on exact revision `a6eacbd1763e1cba6f3b641620bd7af86615e212`. The GitHub connector downloaded the artifact. Its outer SHA-256 matched GitHub's digest `690c7641b9eaa916b42f77b4cb423a8affbe6e0c10ffd44f6876d88819de6aec`. The inner ZIP passed `unzip -t` and matched both independent local packaging runs byte for byte. [Actions run 47065682142](https://github.com/Azrkiel/Application-Agent/actions/runs/47065682142) · [Verified Chrome ZIP](https://github.com/Azrkiel/Application-Agent/actions/runs/47065682142/artifacts/15698349006)

## December 3 desktop continuation

The Windows checkout started clean at `4b094bdd85c8a29d9e1db8d1ea3cedf0473dd100` on `build/application-agent`. The remote implementation branch matched that SHA. Remote `main` was `fda957ccfdda82c874dcf74bb48cfbc34ac6eddf`, a merge containing the published baseline. The baseline hosted `api` and `extension` jobs passed. The downloaded ZIP and the local baseline rebuild matched SHA-256 `7abe9d054568b0e0dfa59c6f5122a0c361208d2a69f65d0294105ebee56e01f4`. [Baseline Actions](https://github.com/Azrkiel/Application-Agent/actions/runs/47066102971) · [Baseline Chrome ZIP](https://github.com/Azrkiel/Application-Agent/actions/runs/47066102971/artifacts/15699643252)

### Reproduction and integrated results

Tested product revision `bea3ab86b1ed34da1625f0ee4223a7b37b196f7b`. Node `24.21.0` and pnpm `11.25.0` ran on WSL Ubuntu `26.04.1`. The API used Python `3.12.13` and uv `0.13.10`. Chromium ran in the Playwright `v1.58.2-noble` Ubuntu `24.04.3` container, image digest `sha256:6446946a1d9fd62d9ae501312a2d76a43ee688542b21622056a372959b65d63d`, with bundled Chrome for Testing `145.0.7632.6`.

| Check | Commands and observed result |
| --- | --- |
| Locked install, lint, typecheck and schema | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @application-agent/contracts schema:check`. Baseline and integrated revision passed on WSL. Windows schema check reproduced a CRLF false-stale result for all nine generated schemas. AA-004 normalizes line endings in the comparison and the same Windows command passed. |
| Prototype and Vitest | `pnpm test`. Baseline passed 5 prototype and 354 Vitest. Integrated revision passed 5 prototype and 366 Vitest across 19 files. The increase is ten employment-title and two style-note cases. |
| API | In `apps/api`, `uv sync --locked` and `uv run --locked pytest` passed with 108 tests at baseline and on the integrated revision. The Windows equivalent `uv run --locked python -m pytest` also passed 108 on the baseline. |
| Build and Chromium | `pnpm build` passed on WSL. The Linux container ran `pnpm exec playwright install chromium` and `pnpm test:e2e` for the integrated source archive and packaged build. All 18 cases passed in 23.7 seconds. The baseline container run passed all 14 cases. The four additional cases use platform-shaped synthetic forms. |
| Package | `python3 scripts/package-extension.py` and `python3 -m zipfile -t dist/application-agent-chrome.zip` passed. Checked seven unique relative paths, the root MV3 manifest, background and panel entry points, four required permissions, optional host declarations, CSP and ZIP integrity. Inner SHA-256 `418e5bf797057f71088213e3787ad9153cd37b61c86e0eb2ca697ba914be3b3d`. |
| Dependency and key checks | `pnpm audit --audit-level high --json` reported 0 high, 0 critical, 6 moderate and 1 low. `uv export --locked --no-dev --no-emit-project --no-hashes` and `uvx --from pip-audit==2.10.0 pip-audit --no-deps --disable-pip -r <locked-runtime-requirements>` reported no known Python runtime vulnerabilities. A targeted `rg -il` scan over source, fixtures and scripts found no matching OpenAI project key, GitHub token or private-key marker. |

The locked Windows installs used the system trust store through `NODE_USE_SYSTEM_CA=1` and `UV_SYSTEM_CERTS=true` after certificate verification failures. Windows Application Control prevented loading the native Rollup module for Vitest, WXT typecheck preparation and build. It also blocked the `pytest` launcher. WSL recovered from a transient `Wsl/Service/E_UNEXPECTED`, then built the source successfully. Playwright 1.58.2 cannot install Chromium for Ubuntu 26.04, so browser tests used the matching Noble image. The image used an archived Playwright dependency tree from the frozen WSL install. `pnpm_config_verify_deps_before_run=warn` allowed pnpm to launch it despite the relocated workspace. CI performs its own frozen install. Two baseline Vitest attempts observed an existing vault test exceed its 5-second timeout and a lookup run miss the 200 ms gate at 218.09 ms, respectively. A fresh baseline run passed 354 tests with lookup p95 82.82 ms. WXT still reported two Zod annotation warnings and a chunk above 500 kB.

### Acceptance and measurements

- **AA-023/031/033/035.** The new lifecycle assertion failed against the published build because `Employment job title` was unknown after linking a confirmed résumé title. The integrated panel displays the exact current title and source excerpt. The test exercises keyboard approval, scope revision, loss of the old approval, explicit relinking, fresh approval, exact readback and abstention on a second application after restart. Unit cases cover expired, conflicting, stale, protected and foreign evidence, ambiguous labels and exact select matching. Broader entity and date routing and review remain open.
- **AA-044.** Greenhouse, Lever, Ashby and Workday each filled **1/1** approved native control in their synthetic fixture. Each test preserved one unapproved confirmed field, one unknown field, one prefilled field and manual protected and custom controls. Observer checks recorded only the approved control's input and change events, with zero clicks, file pickers and submissions. The Workday fixture also added a question and observed zero writes while retaining the unchanged approval. These cases exercise the generic scanner on authored fixture markup. ATS-specific routing, broader per-platform samples and authorized live smoke tests remain open. [Fixture controls and sources](../prototype/fixtures/ats/README.md)
- **AA-050/051.** A manual handoff now previews the bundled writing skill version and supports up to 500 characters of applicant style notes with or without a separately consented sample. Editing notes clears the old preview and draft approval. The lifecycle covers both modes and retains extractive draft validation. Persistent preferences, broader long-form composition and human review of voice remain open.
- **AA-VERIFY-001.** Independent review ran 99 targeted tests at `592da97e19fc7895caff99c563229f34715e27a1` and reproduced suppression of a legacy exact answer when a vault lacked a linked experience. The lead restored normal review in the absence of a live link. The reviewer reran 100 targeted tests on `bea3ab86b1ed34da1625f0ee4223a7b37b196f7b` and separately verified that a stale live link abstains even when a direct answer exists. Review covered source and owner scope, approval freshness, unsupported claims, writes and submission paths.
- **AA-070/072.** The 100-control bridge gate passed at **34.30 ms p95** against 1,000 ms. The 10,000-fact in-memory lookup gate passed at **51.86 ms p95** against 200 ms. Each measured 30 iterations after five warmups on this Windows host with an Intel Core i7-11800H and 16 logical CPUs visible to Linux. Scan timing excludes panel and messaging, and lookup excludes decryption and provider time. The generic bridge observed 80/80 correct test-issued approved writes, 10/10 protected attempts rejected, 20/20 blocked or unapproved values unchanged and zero submits. Curated tests passed for 20/20 top-five eligible retrieval cases, all 12 exact factual drafts, all eight expected abstentions, all 62 adversarial rejections and 24/24 role-fit cases. These measurements cover the exercised synthetic corpora. Human entailment and broader per-platform accuracy remain open.
- **AA-074.** The package has no required host grants. `activeTab` limits explicit invocation to the current tab, `scripting` runs the packaged bridge, `storage` supports local extension state and `sidePanel` hosts review. Optional hosts support the loopback provider and opt-in ATS badge detection. Preliminary policy review confirmed the need to justify each required and optional grant, publish a current privacy policy, and disclose use and sharing before installation. Store listing, signing, authorization and update testing remain open. [Chrome Web Store program policies](https://developer.chrome.com/docs/webstore/program-policies/policies?hl=en) · [Chrome user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)

### Desktop Chrome run

Windows 11 Home `10.0.26200`, installed Google Chrome `158.0.8127.37`. The first manual candidate was the original unmodified `4b094bd` ZIP verified above. Its manifest has `activeTab`, `scripting`, `storage` and `sidePanel`, with loopback and ATS permissions optional. The installed browser attempt established no test profile or host grants. The isolated-profile process launch was blocked by tool policy. The native profile menu showed **Add Chrome profile**, but Windows automation reported that the control was unavailable for activation. Manual setup of a signed-out profile and Load unpacked was requested. The existing profile was left in place. The local fixture returned HTTP 200 from `python -m http.server 8765 --bind 127.0.0.1 --directory prototype`. This host exposes `python`, while `python3` resolves to the Windows Store alias.

The fallback launched headful Chrome for Testing `145.0.7632.6` on the same Windows desktop with a fresh temporary profile and `--load-extension` pointing to the unmodified final `bea3ab8` package. The fixture loaded and the extension service worker appeared. Both Windows UI controllers detected the test window and failed to bind it with `window id 4262760 no longer belongs to Chrome; current owner is Chrome`. The fixture and test window were left open for manual toolbar activation. The fallback established package-load evidence. Its toolbar and consent flow remain unobserved.

| Requested desktop check | Status | Related automated evidence |
| --- | --- | --- |
| 1. Toolbar, current tab, second tab and full reload | Skipped | Chromium exercised packaged injection and exact document/frame scoping. Toolbar and `activeTab` activation require the manual profile. |
| 2. Vault, résumé and source revision | Skipped | Lifecycle verified encrypted memory, source excerpts and approval invalidation after revision changes. |
| 3. Exact approval, intentional abstention and no submission | Skipped | Lifecycle and ATS fixtures checked approved page values and preserved existing, unknown, protected and unapproved controls. |
| 4. Add, remove, replace, route and frame refresh | Skipped | Browser controls and frame suites covered refresh and stale targets. The nested Passport and work-authorization cases passed. |
| 5. Backup, wrong passphrase, isolated copy and same-owner conflict | Skipped | Browser vault and memory tests covered ciphertext, conflict preview, cancel, selected persistence and separate-copy restore. |
| 6. Draft revision, interview pack and PDF attachment | Skipped | Lifecycle tested revised excerpts, supported and incomplete story parts, and generated PDF attachment via Playwright file selection. Native picker use remains open. |
| 7. Keyboard and screen reader | Skipped | Chromium asserted accessible description, focus and Space activation for title approval and Enter focus transfer to résumé export. Manual focus order, visible focus, status announcements, recovery and screen-reader behavior remain unmeasured. |
| 8. Actual optional permission grant and revocation | Skipped | Mocked Chrome worker tests covered opt-in and revocation. No live ATS inspection or entry was authorized. |

Panel-based Chromium tests copy the production package, grant fixture-only host permission and open the side panel as an extension tab. The loopback suite used synthetic data. The manual steps and any live provider, store or deployment check remain open.

Both hosted jobs passed on `bea3ab86b1ed34da1625f0ee4223a7b37b196f7b`. `gh run download 47071782028 -R Azrkiel/Application-Agent -n application-agent-chrome` supplied the inner ZIP. It passed the same root manifest and integrity checks and matched the local SHA-256. GitHub reports outer artifact SHA-256 `82e502c3586ba525f79c337f35c52b3a15f18f1012aef21b230ed67db73b8c2a`. [Hosted Actions](https://github.com/Azrkiel/Application-Agent/actions/runs/47071782028) · [Verified Chrome ZIP](https://github.com/Azrkiel/Application-Agent/actions/runs/47071782028/artifacts/15702815416)

## December 3 midday continuation

The Windows implementation checkout and remote started at `1f3b40380758409bf7a8c445a377ff973b15b20a`. Both hosted jobs passed there. The downloaded inner ZIP passed root MV3 and archive checks with SHA-256 `418e5bf797057f71088213e3787ad9153cd37b61c86e0eb2ca697ba914be3b3d`. Remote `main` advanced to `acde1c04709c94134eb72019d97bb0817abe4f23`, a merge with the same tree as the starting implementation revision. Both jobs passed on that merge. [Starting implementation run](https://github.com/Azrkiel/Application-Agent/actions/runs/47073201269) · [Starting Chrome ZIP](https://github.com/Azrkiel/Application-Agent/actions/runs/47073201269/artifacts/15701854762) · [Main merge run](https://github.com/Azrkiel/Application-Agent/actions/runs/47126708415)

### Source and checks

- **AA-010.** The starting build rejected an entire prototype profile when it contained a global employer motivation. The new migration preserves that answer with `never` reuse and local-only consent. Other explicit global and application-scoped facts keep their scope. The focused adapter and storage suite passed 16 tests. The new browser case exercises consent, restart, plaintext cleanup, encrypted backup and idempotent reimport.
- **AA-023/031/033/035.** A synthetic `Employment organization` native select uses one eligible linked employment fact. The prior build lacked the organization source block. The resolver covers exact labels and options, current literal provenance, correction, scope, expiry, conflict and abstention. The exact confirmed-answer path remains available without a live link.
- **AA-040/042/044.** The Greenhouse-shaped fixture switches between two browser tabs with the same URL and reloads the first document. The worker verified all four ATS fixtures with the earlier package. The Greenhouse check observes cleared approval, a fresh scan of the distinct value on the second tab and one approved write after current review. The other three platform cases continue to exercise the generic bridge.
- **AA-052.** Revision review previews exact selected excerpts with the validator's word and UTF-16 character counts. Empty or over-limit selections disable review. The existing review action rechecks the live vault and selected evidence before accepting revised text.
- **AA-VERIFY-001.** At `e7a6851f7f2b5607ba1560f4c814937aa347094f`, an independent offline run passed 135 functional cases across typed resolution, vault storage, writing, applicant and agent-core tests. The lookup benchmark reached 270.52 ms p95 during concurrent verification. No confirmed product issue remained. The reviewer found that the Windows archive carried CRLF in `skills/writing/SKILL.md`, which changes its embedded bytes. The canonical package uses a fresh Linux Git checkout.

The final tested source was `8cd05c49dd1824869de20021b601542988ca9e3f`. The delta from `e7a6851` scopes two test assertions to the panel's status element and was independently rechecked. Product source is identical across the two revisions.

| Check | Command and result |
| --- | --- |
| Frozen install and static checks | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @application-agent/contracts schema:check` passed with Node 24.21.0 and pnpm 11.25.0 on WSL Ubuntu 26.04. A fresh native Linux Git checkout also passed the frozen install. |
| Prototype and Vitest | `pnpm test --maxWorkers=2` passed 5 prototype and 380 Vitest cases across 20 files. Since the prior 366, it adds 10 organization cases, 3 excerpt preview cases and 1 legacy motivation case. The default local attempt passed 379 cases and measured 212.80 ms p95 in its sole failure. The retry preserved the threshold. |
| API | `uv sync --locked` and `uv run --locked pytest` passed all 108 cases on both Windows and WSL with CPython 3.12.13. |
| Production extension and browser | `pnpm build`, `pnpm exec playwright install chromium` and `pnpm test:e2e --workers=2` passed. All 19 packaged Chromium cases passed in 49.0 s. A separate run of `pnpm test:e2e tests/e2e/ats-controls.spec.ts tests/e2e/browser-controls.spec.ts tests/e2e/frame-controls.spec.ts --workers=2` passed 13 cases in 27.1 s. The first eight-worker run timed out on Greenhouse and vault reconciliation and found an ambiguous status locator in the added migration test. The corrected test and both timed-out cases passed on rerun. The browser container used the Playwright `v1.58.2-noble` image and relocated frozen Linux dependencies. WXT reported its existing Zod annotation and large-chunk warnings. |
| Chrome archive | `python3 scripts/package-extension.py` and ZIP integrity checks passed with seven unique relative paths and a root MV3 manifest. Checked the packaged background and side-panel entry points, required permissions, CSP and absence of mandatory host grants. A second packaging pass matched byte for byte. SHA-256 `ae4b2c23788cce9d8e5ab9a0d81fdfd9f5f853e8df0455f8779ec929691359e3`. |
| Dependency and key checks | `pnpm audit --audit-level high --json` reported 0 high, 0 critical, 6 moderate and 1 low. The locked Python runtime audit with `pip-audit 2.10.0` reported no known vulnerabilities on WSL. Windows Application Control blocked the audit executable and module fallback on Windows. The targeted key scan found no matches in tracked code and fixtures. |

### Measured release gates

- The 100-control bridge scan measured **11.90 ms p95** against 1,000 ms. The 10,000-fact lookup measured **141.65 ms p95** against 200 ms. These checks used five warmups and 30 measured iterations on the Intel Core i7-11800H Windows host with 16 logical CPUs, WSL and Chromium 145.0.7632.6 in the Noble container. Scan timing excludes messaging and rendering. Lookup excludes vault decryption and provider time.
- The benchmark observed **80/80** correct approved native writes, **20/20** protected or unapproved values unchanged, and **zero** submissions. The four ATS-shaped fixtures each observed one correct approved native write. The count covers four synthetic platform-specific samples.
- The frozen lexical corpus achieved **20/20** top-five eligible matches. The grounding corpus accepted all 12 factual drafts, abstained in all eight expected unknown cases, and rejected all 62 adversarial responses. The role-fit suite passed 24 cases. Human entailment and live site accuracy remain open.

### Windows desktop results

On Windows 11 Home build `26200`, installed Chrome `158.0.8127.37`, the localhost fixture returned HTTP 200. The resumed headful Chrome for Testing `145.0.7632.6` window used a new signed-out profile and loaded the unmodified `bea3ab8` extension. Only the package's original manifest permissions applied. Windows automation returned `window id 133580 no longer belongs to Chrome; current owner is Chrome` twice. The prior window had the equivalent error with ID 4262760. The user then manually invoked the toolbar action and reported that the panel opened and Scan page reported success. Scan reads the current page into review state. Vault persistence requires a separate explicit confirmation.

| Required desktop check | Observed outcome |
| --- | --- |
| 1. Toolbar activation, scan, second tab and reload | User-reported pass for panel activation and the scan success message. Field readback, tab switch and reload remain unobserved. |
| 2. Encrypted vault, résumé confirmation and source revision | Skipped. Vault persistence unverified. |
| 3. Exact approval, readback, preserved controls and no submit | Skipped. |
| 4. Dynamic controls, SPA, frame and protected labels | Skipped. |
| 5. Encrypted backup, wrong passphrase, copy, conflict and restart | Skipped. |
| 6. Draft revision, interview pack and native PDF picker | Skipped. |
| 7. Manual keyboard traversal and screen-reader announcements | Skipped. |
| 8. Actual optional ATS permission grant and revocation | Skipped. No prompt was exercised. |

The packaged Chromium fixtures use a local synthetic site and open the panel as an extension tab. Controlled fixture scans use a loopback-only test grant. Live ATS, billable provider, manual accessibility, and distribution gates remain open.

### Hosted verification

Both the `extension` and `api` jobs passed on the fast-forwarded `8cd05c49dd1824869de20021b601542988ca9e3f` source revision. `gh run download 47167603915 -R Azrkiel/Application-Agent -n application-agent-chrome` supplied the inner ZIP. The root manifest and all seven entries validated, and its SHA-256 matched the repeatable local package. GitHub reports outer artifact digest `c3cc849471980add072a6796d9cc5bd34291131dc3f630bb87104712e78a1340`. [Exact hosted run](https://github.com/Azrkiel/Application-Agent/actions/runs/47167603915) · [Verified Chrome ZIP](https://github.com/Azrkiel/Application-Agent/actions/runs/47167603915/artifacts/15756058822)

Both jobs also passed at evidence revision `2073b8fe8b4800c2772f675a10ce3f1ff10731e2`. Its separately downloaded Chrome ZIP had the same verified inner SHA-256. [Evidence revision run](https://github.com/Azrkiel/Application-Agent/actions/runs/47168217022) · [Matching Chrome ZIP](https://github.com/Azrkiel/Application-Agent/actions/runs/47168217022/artifacts/15757437932)

## December 3 cloud continuation

The fresh cloud checkout started clean at `64b09e3c4df84e3ab8984543a25a497ecd58ca04`. Remote `main` was `8fdf514ad4174ab94b3cd2eff9e54812dd4214f9`. Both references resolved to tree `b05aa75e4c60ed91eef4e8aca08c743b37440904`. Both the extension and API jobs succeeded for each reference. The GitHub connector downloaded artifact `15758320508`. Its inner ZIP passed the integrity and root MV3 manifest checks and matched the baseline cloud ZIP byte for byte at SHA-256 `ae4b2c23788cce9d8e5ab9a0d81fdfd9f5f853e8df0455f8779ec929691359e3`. [Implementation CI](https://github.com/Azrkiel/Application-Agent/actions/runs/47168930396) · [Chrome ZIP](https://github.com/Azrkiel/Application-Agent/actions/runs/47168930396/artifacts/15758320508) · [Main CI](https://github.com/Azrkiel/Application-Agent/actions/runs/47170842497)

**AA-010.** Changing the saved revision while preserving ciphertext let the unlocked baseline session export its previous envelope. The candidate checks version, owner, revision, salt, nonce, and ciphertext. The regression confirms that export, update, and deletion reject the changed row with `MemoryConflict` and preserve the stored row and in-memory revision. Focused memory and vault tests passed 17/17. The exact product commit is `cd5e0ed325696b10dfe10b2ccd96d3d947425fe1`. Broader schema upgrade and repository interface coverage remain open.

| Check | Cloud result |
| --- | --- |
| Frozen install and static checks | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck` and `pnpm --filter @application-agent/contracts schema:check` passed on the Debian 13 cloud host using Node 24.22.3 and pnpm 11.25.0. |
| Prototype and Vitest | `pnpm test` passed 5 prototype tests and 380 Vitest tests at baseline and 5 prototype tests and 381 Vitest tests on the candidate. The lookup threshold test passed in both runs. An isolated candidate measurement on the host was 90.99 ms p95 against 200 ms. |
| API | `uv sync --locked` and `uv run --locked pytest` passed all 108 cases on the host with CPython 3.12.14. The candidate changes only the TypeScript memory package. |
| Debian host browser runs | `pnpm exec playwright install chromium` and `pnpm test:e2e` passed all 19 Chromium tests using one worker at baseline (41.7 s) and on the candidate (44.3 s). The 100-control bridge scan measured 8.80 ms and 23.30 ms p95 respectively against 1,000 ms. |
| Chrome archive | `pnpm build`, `python3 scripts/package-extension.py`, `python3 -m zipfile -t dist/application-agent-chrome.zip` and `sha256sum dist/application-agent-chrome.zip` passed on the host. The candidate root manifest reports MV3, version `0.1.0`. Candidate SHA-256 `4106b9b4187124338862b46eb36147de4b7c80dd0df128940e47105f98b779ee`. |
| Ubuntu 24.04 static checks, API, and packaging | Ubuntu 24.04.5 LTS with Node 24.22.3, pnpm 11.25.0, CPython 3.12.14, and the host's frozen dependencies passed lint, typecheck, schema, 5 prototype tests, 381 Vitest tests, and 108 API tests. The 10,000-fact lookup measured 21.74 ms p95 against 200 ms. The build and ZIP checks produced the same candidate SHA-256 as the host. |
| Ubuntu 24.04 browser runs | `pnpm exec playwright install chromium` and `pnpm test:e2e` passed. The baseline passed 19 cases in 41.8 s and the candidate passed 19 cases in 40.7 s. Both used one worker. The scan measured 4.00 ms and 3.80 ms p95 respectively. |

The stock Playwright `v1.58.2-noble` image pulled successfully. The Docker VFS driver ran out of space while creating its container. The recovery used an Ubuntu 24.04 base, `pnpm exec playwright install-deps chromium`, and the same Playwright-managed Chromium 145.0.7632.6. The locked Node install ran on the cloud host and its dependencies were mounted for the Noble checks.

The isolated Windows profile was unavailable in this cloud workspace. Windows desktop, live ATS, live provider and publication results remain pending. The candidate work is committed locally.

## AA-010 encrypted vault acceptance

The baseline implementation branch at `813a216a3adbdefbbafe4dcb28b02b8a9445feba` had the same tree as merged `main` at `e96bb147e4032d84be6cba16130620d2ada69a0b`. Vault sessions now use a repository interface for envelope reads and conditional commits. Dexie checks that the session is unlocked and that the full persisted envelope matches before updating or deleting it.

The migration regression constructs an encrypted v1 vault using the historical authentication header. Opening it keeps the original row. An injected failure after the v2 IndexedDB put rolls back the transaction and preserves the v1 row and session revision. A successful retry advances the vault revision once. Restarting and unlocking preserves the owner, fact UUID, application scope, source document and literal evidence span. Another owner's encrypted vault stays byte-identical. The regression also checks that a v1 backup restores into a v2 vault and rejects a relabeled envelope. The packaged Chromium migration test separately verifies consent, plaintext cleanup, restart and idempotent reimport of prototype data.

The frozen install passed on the cloud host with Node 24.22.3 and pnpm 11.25.0. Using those dependencies on Ubuntu 24.04, lint, typecheck, contract schema check, 5 prototype tests, 382 Vitest tests, build, 19 Chromium tests and 108 locked API tests passed. The Chromium suite ran with one worker in 39.6 s. Scan p95 was 4.00 ms and lookup p95 was 27.70 ms. The production ZIP passed integrity and root MV3 manifest checks. Repackaging on the host reproduced SHA-256 `1cfff533ab45efbd31576af1cd8e8b8b90d18f5b8dae56fd7e45bd66967bfddc`.

## AA-011 and AA-012 onboarding and fact correction acceptance

The verified AA-010 commit `f6c3d990293091c9511d0749e8f696dd8485f79b` arrived through `af6b5cc38ecab8e3839200c4a52e378bbd03e7f6` on `build/application-agent`. The clean checkout fast-forwarded over those two commits. GitHub `main` was `e96bb147e4032d84be6cba16130620d2ada69a0b`. The tested implementation is `cf8fa4247675f31d3d189748215ba45ff1a35486`.

- **AA-011.** The side panel shows confirmed, skipped, declined, conflicting and unanswered items while presenting one question at a time. A synthetic applicant confirmed an answer, skipped education, declined employment, paused and resumed. Restarting Chrome with the same profile and unlocking restored the confirmed answer and decisions. The next question was still about projects and its unconfirmed draft was empty. An expired or deleted answer becomes incomplete when no eligible replacement exists.
- **AA-012.** The same vault contained a confirmed résumé excerpt and an interview-only email. An application-scoped contradiction blocked the global name from reuse until the applicant explicitly deleted the contradictory fact. The correction kept the global name and interview-only email in their existing scopes. The source history retained the original title, literal excerpt, source revision, paragraph and offsets. The changed name had a new applicant confirmation and its previous approval cleared. An exact new approval filled the corrected name only. Canceling deletion preserved the record. Confirming deletion returned the question to incomplete and neither value could be reused. The form remained unsubmitted.

### Verification commands and results

Ubuntu 24.04.5 LTS used Node 24.22.3, pnpm 11.25.0, Chrome for Testing 145.0.7632.6 and CPython 3.12.14.

| Check | Command and outcome |
| --- | --- |
| Frozen dependencies | `pnpm install --frozen-lockfile` passed on the Debian cloud host after pnpm retried intermittent registry 503 and socket errors. `pnpm install --frozen-lockfile --store-dir /work/pnpm-store` passed in Noble using the mounted workspace. |
| Static checks | `pnpm lint`, `pnpm typecheck` and `pnpm --filter @application-agent/contracts schema:check` passed. |
| Focused unit regression | `pnpm exec vitest run packages/applicant/src/index.test.ts packages/memory/src/index.test.ts apps/extension/src/core.test.ts apps/extension/src/fact-reuse.test.ts --maxWorkers=2` passed all 26 tests. |
| Prototype and full Vitest | `pnpm test --maxWorkers=2` passed 5 prototype and 383 Vitest tests. The 10,000-fact lookup measured 61.18 ms p95 against 200 ms. |
| Locked API | In `apps/api`, `uv sync --locked` and `uv run --locked pytest` passed all 108 tests. |
| Focused Chromium regression | `pnpm test:e2e tests/e2e/lifecycle.spec.ts -g 'resumes onboarding' --workers=1` passed. The first Debian run failed at the provenance assertion because the captured excerpt used rendered text and the assertion used DOM text. Using rendered text on both sides passed on retry and again in Noble. |
| Full Chromium | `pnpm test:e2e --workers=1` passed all 20 cases in 50.2 s. Scan p95 was 5.80 ms against 1,000 ms. The first Noble run had 10 launch failures because the mounted Playwright cache lacked `chromium_headless_shell-1208`. Mounting that browser alongside Chromium and FFmpeg fixed all 10 failures. |
| Package | `pnpm build`, `python3 scripts/package-extension.py`, `python3 -m zipfile -t dist/application-agent-chrome.zip` and `sha256sum dist/application-agent-chrome.zip` passed. Inspected seven unique archive paths, the root MV3 manifest, the packaged worker and side panel, and the absence of mandatory host grants. SHA-256 `79380e25ddca26cc2b61c7acabf6161ca075534b47ddb0bbb8a783a9bcd33f42`. WXT reported its existing Zod annotation and bundle-size warnings. |
| Dependency audit | `pnpm audit --audit-level high --json` exited successfully and reported 0 high, 0 critical, 6 moderate and 1 low. |

The Playwright `v1.58.2-noble` image pulled successfully, and the Docker VFS driver ran out of space while creating its container. The retry used `ubuntu:24.04`, the browser downloaded by `pnpm exec playwright install chromium`, and `node node_modules/@playwright/test/cli.js install-deps chromium` in Noble. The first apt setup failed to load the CA file, and the host bundle alone did not trust the proxy. Adding the environment proxy CA to the combined bundle restored the signed Ubuntu package installs.

### Native Linux Chrome side panel

The headful smoke served the local fixture with `python3 -m http.server 8776 --bind 127.0.0.1 --directory prototype` and ran `AA_NATIVE_ALLOW_FIXTURE=1 timeout 55s xvfb-run -a /codex-tools/node/bin/node /work/native-panel.mjs` in Noble. The scratch harness used a new Chrome profile, a test-only `Ctrl+Shift+Y` extension action shortcut and a fixture-only loopback grant in its copy of the unpacked extension. Chrome reported a real `SIDE_PANEL` context on both starts. The smoke passed pause, skip, decline, restart, unlock, progress readback, scan, correction, approval invalidation and explicit deletion. The packaged Chromium regression supplies the source provenance, conflict and approved-fill assertions.

Early smoke attempts timed out after the harness selected a hidden field and queried the extension API before initialization. An overlapping build also briefly removed the manifest while the harness was copying the package. Filtering closed panels, waiting for the extension context and running against the completed build recovered those attempts. A run with only the keyboard shortcut opened the panel and resumed the interview, then reported `Application changed. Scan the current page.` The successful native scan used the fixture grant. Toolbar-only page access after restart and isolated Windows desktop acceptance remain pending. No live ATS, billable provider, publication or deployment checks were run.

## December 4 native toolbar acceptance

The focused AA-040 fix is `dabae158119fe89b3e4f2d155723cf54ba65c334`. It was tested on Ubuntu 24.04.5 LTS with Chrome for Testing 145.0.7632.6, Node 24.22.3, pnpm 11.25.0 and CPython 3.12.14.

A real click on the pinned icon in the previous package opened a native `SIDE_PANEL` context. Chrome withheld the active fixture tab URL, and Scan page reported `Application changed. Scan the current page.` The new worker clears the saved native toggle behavior and opens the panel from the action event. That user gesture grants temporary access to the clicked tab. The manifest requires Chrome 116 for `sidePanel.open()` and keeps the same permissions. [Chromium issue](https://issues.chromium.org/issues/336592430) · [Chrome Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) · [Chrome activeTab permission](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)

An initial same-path upgrade restored the panel but retained the old service-worker listener even after the manifest changed. Advancing the version alone reproduced that failure. The final 0.1.1 package uses a versioned worker filename. After reloading the unpacked extension and restarting Chrome, the upgraded profile registered the new listener and kept the same encrypted vault. Initial native automation also encountered a detached DevTools session and clicked the adjacent Extensions control when the open panel shifted the toolbar. A clean profile and the correct toolbar position recovered the native runs.

The exact packaged extension passed in a fresh profile and in a profile upgraded from 0.1.0. Both used the pinned toolbar icon and Chrome's temporary tab grant. Neither run granted a host permission. After restarting, the toolbar click allowed Scan page to read back the confirmed synthetic answer from the active application. A same-URL reload retired its approval and required a fresh scan. A separate tab at the same URL withheld access and cleared the previous review. Clicking the toolbar for that tab enabled a scan, and the answer still required its own approval. The same native workflow also passed onboarding resume, correction, approval invalidation and explicit deletion.

| Check | Command and outcome |
| --- | --- |
| Native Chrome | Served the fixture with `python3 -m http.server 8776 --bind 127.0.0.1 --directory prototype`. Ran `AA_CURRENT_EXTENSION=/work/current-toolbar-extension timeout 55s xvfb-run -a -s '-screen 0 1440x900x24' /codex-tools/node/bin/node /work/toolbar-panel.mjs` in Noble. Repeated with `AA_PREVIOUS_EXTENSION=/work/previous-extension` to test the in-place unpacked upgrade. Both directories contained extracted verification ZIPs. The scratch harness pinned the icon through profile preferences and clicked it with `xdotool`. Chrome reported a native side-panel context. |
| Frozen install and audit | `pnpm install --frozen-lockfile --store-dir /work/pnpm-store` and `pnpm audit --audit-level high --json` passed. The audit reported zero high or critical advisories. |
| Static and focused checks | `pnpm lint`, `pnpm typecheck` and `pnpm --filter @application-agent/contracts schema:check` passed. `pnpm exec vitest run apps/extension/src/detection-background.test.ts --maxWorkers=2` passed all four cases. |
| Full suites | `pnpm test --maxWorkers=2` passed 5 prototype and 384 Vitest tests. `pnpm test:e2e --workers=1` passed all 20 cases in 54.8 s. The lookup and scan p95 were 69.99 ms and 12.00 ms. In `apps/api`, `uv sync --locked` and `uv run --locked pytest` passed all 108 tests. |
| ZIP | `pnpm build`, `python3 scripts/package-extension.py`, `python3 -m zipfile -t dist/application-agent-chrome.zip` and `sha256sum dist/application-agent-chrome.zip` passed. The seven-entry archive contains the root MV3 manifest, its versioned worker and the referenced side panel. SHA-256 `7cea3aa6b07778117e0fe04e8b0dff27deafccbe75f31402bb3787d1edcaa76f`. |

Linux toolbar-only scanning after restart is verified. Windows acceptance requires a connection to the isolated Windows profile.

## December 4 M2 and M3 acceptance

The tested implementation revision on `build/m2-m3` is `de1c15f3340d7dfbe95466104de6d53a6770c42f`. The checkout was clean at `af6b5cc38ecab8e3839200c4a52e378bbd03e7f6` before recovery. `git ls-remote` and `git fetch origin refs/heads/recovery/application-agent-0.1.1:refs/heads/recovered-0.1.1` resolved the verified tip `3c205595d64cc6ce328feb04e5edf12609b2575a`. The four recovered commits are `cf8fa42`, `2b0dcb1`, `dabae15`, and `3c20559`. `git merge-base --is-ancestor` confirmed the verified AA-010 commit `f6c3d990293091c9511d0749e8f696dd8485f79b` and each prerequisite. Implementation started with `git switch -c build/m2-m3 recovered-0.1.1`.

- **AA-023.** All 20 labeled evidence items from the frozen retrieval corpus appeared in the first five results. Linked evidence must point to a current, undeleted source and an exact span owned by the current applicant. Outbound retrieval requires consent on the fact and its linked sources. The regressions cover foreign owners, wrong application scope, expiry, essay exclusion, stale revisions, changed source text, missing consent and contradictions. Exact structured answers resolve from confirmed values in the vault. Linked employment details retain their source and revision.
- **AA-031.** The frozen resolver corpus still has 61 correct supported cases and 71 correct abstentions. Focused cases exercise personal, education, experience, preference, eligibility, sensitive, narrative and manual routing. Native controls validate value format and declared constraints. Ambiguous choices and meaningful punctuation differences abstain. Eligibility and sensitive fields require manual entry.
- **AA-033.** The required unknown appears first, with one question available. The applicant reviews the literal answer, reuse scope, expiry and sharing setting before confirming. Skip and decline leave the form blank and save no fact. A conflicting scoped answer suspends the proposal and its prior approval until the applicant corrects the conflict in memory. A successful confirmation advances the vault revision and recomputes the current page's deterministic proposals. It retires drafts and approvals bound to the previous revision across that page.
- **AA-035.** The panel shows exact values, literal excerpts with source metadata, and reasons for unknown and manual fields. Rejecting an answer clears approval. Editing an approved draft retires it, and revalidation returns the revision for fresh review. Approval binds the exact value and its evidence to the current vault, field and application session. The browser writes only after an explicit Fill approved action and confirms the actual control value. Submission remains manual.

The native run loaded the extracted ZIP into a fresh Chrome for Testing profile. A real click on the pinned toolbar action opened a `SIDE_PANEL` context and granted temporary access to the fixture tab. One synthetic applicant used two application URLs. The first application received the approved name and revalidated CAD draft after explicit fill. The rejected phone stayed empty, as did the declined email and protected work authorization. The prefilled university value survived. The conflict kept the name blank until it was explicitly resolved and approved again. Navigation to the second application retired the stale approval and kept the application-scoped phone out of its proposals and form. Neither application recorded a submission. The packaged Playwright tests separately exercised résumé source citations, the second application after restart, and the same review boundaries.

### Commands and results

Ubuntu 24.04.5 LTS used Node 24.22.3, pnpm 11.25.0, Chrome for Testing 145.0.7632.6 and CPython 3.12.14.

| Check | Command and outcome |
| --- | --- |
| Frozen install | `pnpm install --frozen-lockfile --store-dir /workspace/scratch/aa-verify/pnpm-store` passed in Noble. |
| Static checks | `pnpm lint`, `pnpm typecheck` and `pnpm --filter @application-agent/contracts schema:check` passed. |
| Focused retrieval and vault | `pnpm exec vitest run packages/agent-core/src packages/memory/src apps/extension/src/{vault,experience-proposals}.test.ts --maxWorkers=2` passed 128 tests on the Debian host. |
| Focused resolver | `pnpm exec vitest run apps/extension/src/{core,evaluation,experience-proposals}.test.ts --maxWorkers=2` passed 170 tests on the Debian host. |
| Prototype and Vitest | `pnpm test --maxWorkers=2` passed 5 prototype and 395 Vitest tests in Noble. The 10,000-fact lookup was 37.25 ms p95 against 200 ms. |
| Locked API | In `apps/api`, `uv sync --locked` and `uv run --locked pytest` passed all 108 tests. |
| Chromium | `pnpm test:e2e tests/e2e/lifecycle.spec.ts --workers=1` passed both lifecycle tests on the preceding candidate. On the final revision, `pnpm test:e2e --workers=1` passed all 20 tests in 52.9 s, including both lifecycle tests. Scan p95 was 4.70 ms against 1,000 ms. |
| Chrome package | `pnpm build`, `python3 scripts/package-extension.py`, `python3 -m zipfile -t dist/application-agent-chrome.zip` and `sha256sum dist/application-agent-chrome.zip` passed. SHA-256 `ad7a9b7597d1e5d20e1c042abbe1c7c8fc22b1e69b2d876252fe6bb6e84e32a6`. WXT emitted the existing Zod annotation and bundle-size warnings. |
| Native side panel | Extracted the verification ZIP with `python3 -m zipfile -e dist/application-agent-chrome.zip /workspace/scratch/aa-verify/native-extension`. Served the fixture using `python3 -m http.server 8787 --bind 127.0.0.1 --directory prototype`. Ran `xvfb-run -a -s '-screen 0 1440x900x24' timeout 70s node /workspace/scratch/aa-verify/native.mjs`. The scratch harness pinned the icon through the new profile's preferences, clicked it with xdotool and drove the actual panel through DevTools. The final run passed. |

The stock Playwright Noble image pulled, then the Docker VFS driver ran out of space creating the container. Removing that test image freed space for Ubuntu 24.04.5 LTS with Playwright-managed Chromium, its headless shell and FFmpeg on a mounted cache. The Ubuntu dependency install succeeded after creating the container's CA directory and supplying the combined trust bundle. The initial focused unit run needed `pnpm --filter @application-agent/extension exec wxt prepare`. It also exposed valid legacy notes evidence and a scope-adapter compatibility expectation. The retry preserved both. The first full unit run found a scope-edit test whose claimed span was absent from its fixture. Adding a literal source and span fixed the failure. Native retries corrected the toolbar coordinate after the browser painted, used an unoccupied fixture port, and selected the row's Delete fact button directly.

The isolated Windows profile is still required for Windows acceptance. Live ATS, billable providers, store publication and deployment remain pending separate authorization.

## AA-030 ChatGPT plan drafting

Source `8fc38ec380253dd0521bc9b8a1c50b32f85b3d83` is based on the PR #7 merge at `e401befd0f05c0ef378e2217885b3da45d363455`. The local service defaults connected drafting to ChatGPT plan usage and requires an explicit configuration for API-key billing. [Follow-up PR](https://github.com/Azrkiel/Application-Agent/pull/8) · [Local setup](../apps/api/README.md#optional-connected-drafting)

The API suite used synthetic signed ID tokens, a mocked OpenAI transport, and temporary credential files. It verified state, PKCE, nonce, consent, refresh and token rotation, sign-out revocation, credential storage, rejection after a connection change, and provider failures. An interrupted stream never produced a draft. The packaged Chromium fixture intercepted the sign-in launch and the loopback calls. It verified the account shown in the panel, the separately confirmed evidence send, and that the returned draft reached review with the application field still empty.

| Check | Result on Ubuntu 24.04.5, Node 24.22.3, pnpm 11.25.0, and CPython 3.12.14 |
| --- | --- |
| Frozen workspace | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, and `pnpm --filter @application-agent/contracts schema:check` passed. |
| Prototype and Vitest | `pnpm test --maxWorkers=2` passed 5 prototype and 395 Vitest tests. |
| Locked API | `uv sync --locked` and `uv run --locked pytest` passed 114 tests. |
| Chromium | `pnpm test:e2e --workers=1 --reporter=list` passed 20 tests in 55.6 seconds. |
| Package | `pnpm build`, `python3 scripts/package-extension.py`, and `python3 -m zipfile -t dist/application-agent-chrome.zip` passed. ZIP SHA-256 `29a51a03ebbf9dc40191e9e6adb86c15f056ff11a24261ad57a3c588c41d7850`. |

A separate integration smoke ran the TypeScript client against the actual FastAPI service over loopback with a synthetic OpenAI upstream. It completed the signed callback, discovered a model, streamed and validated a draft, then disconnected and rejected a request bound to the prior connection.

Live acceptance requires a user to authorize an eligible ChatGPT account and send a synthetic reviewed draft from the locally running service. These checks used no live inference or paid API key.

## December 4 M4 browser verification

M4 branched from recovered Chrome 0.1.1 tip `3c205595d64cc6ce328feb04e5edf12609b2575a`. The fresh checkout initially resolved to `af6b5cc38ecab8e3839200c4a52e378bbd03e7f6`. Before editing, `git status -sb`, `git rev-parse HEAD`, and `git ls-remote` identified the clean checkout and its remote. GitHub did not resolve `3c20559` or `dabae15` at that point. After the recovery ref appeared, `git fetch origin refs/heads/recovery/application-agent-0.1.1:refs/heads/recovered-0.1.1` restored four commits with their original SHAs. The intervening changes covered onboarding, fact correction, the toolbar action, and verification. `git merge-base --is-ancestor` confirmed both `f6c3d990293091c9511d0749e8f696dd8485f79b` and `dabae158119fe89b3e4f2d155723cf54ba65c334` in the recovered history. M4 uses the separate `build/m4-browser` worktree. [Recovery branch](https://github.com/Azrkiel/Application-Agent/tree/recovery/application-agent-0.1.1) · [Draft PR](https://github.com/Azrkiel/Application-Agent/pull/6)

The frozen synthetic suite and ZIP used source commit `7262e2769f011bed5d63e75aaedc6957b93bcefe`. Native Chrome tested the identical ZIP with the profile-cleanup retry in harness commit `6b0f797e485558108aa4121dd793657295208746`. The test environment was Ubuntu 24.04.5 LTS, Node 24.22.3, pnpm 11.25.0, CPython 3.12.14, and Playwright-managed Chromium 145.0.7632.6. The native smoke used Google Chrome for Testing 145.0.7632.6.

| Check | Exact command and result |
| --- | --- |
| Frozen install and static checks | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, and `pnpm --filter @application-agent/contracts schema:check` passed on Noble. |
| Prototype and Vitest | `pnpm test --maxWorkers=2` passed 5 prototype and 384 Vitest tests. Local retrieval p95 was 50.30 ms on 10,000 facts. |
| API | In `apps/api`, `uv sync --locked` and `uv run --locked pytest` passed 108 tests. |
| Focused browser checks | `pnpm test:e2e tests/e2e/browser-controls.spec.ts tests/e2e/ats-controls.spec.ts tests/e2e/frame-controls.spec.ts --workers=1` passed 16 cases. `pnpm test:e2e tests/e2e/browser-controls.spec.ts -g "actual React" --workers=1` and `pnpm test:e2e tests/e2e/ats-controls.spec.ts -g greenhouse --workers=1` separately passed the React state and approved-batch partial failure checks. Adapter implementation was exercised first with `-g 'greenhouse\|lever'`, then with `-g 'ashby\|workday'` against the ATS spec and one worker. Both pairs passed on the Debian development host before the Noble rerun. |
| Packaged Chromium | `pnpm exec playwright install chromium` supplied the pinned browser. On Noble, `pnpm test:e2e --workers=1 --reporter=list` passed 23 cases in 1.1 minutes. The 100-control scan measured 7.90 ms p95. The fixture tests use the build output and add test grants only to isolated copies. |
| Production ZIP | `pnpm build`, `python3 scripts/package-extension.py`, `python3 -m zipfile -t dist/application-agent-chrome.zip`, and `sha256sum dist/application-agent-chrome.zip` passed. `diff -qr apps/extension/.output/chrome-mv3 /workspace/scratch/m4-work/final-extension` verified the extracted ZIP matched the production output. It has seven entries, including root MV3 manifest 0.1.1, `background-0-1-1.js`, and `sidepanel.html`. ZIP SHA-256 is `6ede14d35fe59b9071cfaff85729126c6f7080b54bb6601434fe303f4b95d5bf`. |
| Hosted CI | Both PR jobs passed for the tested source. `gh run download` received HTTP 403 from the artifact redirect. The GitHub connector download succeeded. Both ZIP layers passed `python3 -m zipfile -t` and `cmp` found the inner ZIP byte-identical to the Noble build. [CI run](https://github.com/Azrkiel/Application-Agent/actions/runs/47280618665) · [Artifact](https://github.com/Azrkiel/Application-Agent/actions/runs/47280618665/artifacts/15816110864) |

The matching Playwright Noble image downloaded but its Docker VFS container creation failed with `ENOSPC`. That also interrupted an early host typecheck. The retry removed the downloaded image and used the `ubuntu:24.04` base with `pnpm exec playwright install-deps chromium`, then ran the frozen install and checks in Noble. The first locked API run failed TLS verification. The retry trusted the execution environment's CA bundle through `SSL_CERT_FILE` and `UV_SYSTEM_CERTS=true`. An early adapter pass found an unnecessary regex escape in lint. The committed correction passed lint and both hosted PR jobs. The production build emitted Rollup notices about dependency annotations and the existing large chunks.

### Native toolbar and session isolation

The native harness loaded the extracted ZIP without editing the manifest. It used an isolated signed-out Chrome profile, a 1440 × 900 Xvfb display, and a pinned icon set through the new profile's preferences. `xdotool` clicked the real toolbar action, reloaded with Ctrl+R, and opened the second tab with Ctrl+T and address entry. DevTools inspected the real `SIDE_PANEL` context, exercised its controls and same-document history navigation, and used `Target.closeTarget` to stop the extension worker. The next pinned-icon click started a worker with a different target ID. Chrome showed the active tab URL only after the appropriate toolbar grant. `chrome.permissions.getAll()` reported an empty origin list both before and after the checks. [Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [Chrome scripting targets](https://developer.chrome.com/docs/extensions/reference/api/scripting) · [Chrome Side Panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)

```sh
# Fixture server in a separate terminal
python3 -m http.server 8776 --bind 127.0.0.1 --directory prototype

# Smoke test
python3 -m zipfile -e dist/application-agent-chrome.zip /workspace/scratch/m4-work/final-extension
AA_CHROME=/workspace/scratch/m4-work/cft/chrome-linux64/chrome \
AA_UNPACKED=/workspace/scratch/m4-work/final-extension \
timeout 70s xvfb-run -a -s '-screen 0 1440x900x24' \
  /opt/m4-tools/node/bin/node scripts/smoke-native-chrome.mjs
```

A different SPA application in the same document did not receive the first application's scoped answer or approval. Returning to the original application required a new approval. Reloading at the same URL replaced the document and cleared the review. A second tab at that URL had a different tab ID, withheld its URL from the extension until its own toolbar click, and required its own scan and approval. Only the second tab received the approved value. The existing second-tab value stayed untouched. Packaged Chromium separately verified the exact same-origin frame and refused the foreign and stale frames.

Initial native harness attempts encountered a Chrome startup delay, an extra password field in the closed backup section, and a click before the toolbar rendered. The harness now waits for DevTools, selects the setup inputs by name, and waits for the real panel. The final-package test first passed its browser assertions but exited with `ENOTEMPTY` during temporary-profile cleanup. The cleanup retry passed with the same ZIP. The previous 0.1.0-to-0.1.1 upgrade result remains recorded above.

### Scanner, filler, and adapter acceptance

AA-041 covered visible enabled native inputs, textareas, selects, radio groups, and checkbox groups, plus manual descriptors for rich text, ARIA comboboxes, multi-option checkbox groups, multi-selects, file inputs, and ambiguous or unlabeled fields. Hidden, disabled, inert, transparent, and marked honeypot fields remain outside the fill path. Closed shadow roots and inaccessible cross-origin frames require direct page interaction.

AA-042 covered exact value approval and a separate fill action, the original target and label/option identity, native constraint checks before input events, changed options, moved and replaced controls, immediate post-event readback, real React state, and partial failure reporting. In the Greenhouse batch, a site handler populated a second approved field during the first write. One field was filled, the second value was preserved, and the panel reported the rejected write. Existing answers require direct applicant edits. Synthetic observers recorded zero clicks, file chooser openings, or submissions. The Workday certification and Continue controls stayed untouched.

| ATS | Synthetic result |
| --- | --- |
| Greenhouse | First name filled correctly. A structured location presented as a plain text field stayed manual. Partial fill preserved the site-entered value. |
| Lever | Full name filled correctly. A policy identifier presented as a plain text field stayed manual. |
| Ashby | Office preference filled correctly. An attachment path presented as a plain text field stayed manual. |
| Workday | Phone filled correctly. A neutral control in Voluntary disclosures stayed manual. Appending a question retained the unchanged approval and wrote nothing until the explicit fill. |

Each matching route and its generic fallback used the same local HTML, DNS was disabled, and the harness fulfilled only its two synthetic URLs. The adapter-specific row returned to ordinary review on the generic route. [Platform fixtures and official sources](../prototype/fixtures/ats/README.md)

Isolated Windows toolbar, access, and session acceptance stays open for AA-040. AA-044 live ATS checks require separate authorization and observation for each platform. The existing review path supplied the synthetic approval handoff. M2/M3 contract confirmation and integration against its branch remain pending in the draft PR. Live provider billing, Chrome Web Store publication, and deployment require separate authorization.

## December 4 combined M2–M4 acceptance

Local candidate `7da59b176d1a51dbd8e3f43473e4b776897f7335` merges `origin/main` at `da630068867b04434af11a8ec31d3d4bf3f126ce` and `origin/build/m4-browser` at `ec354696bae33cc27ca6b0c336eb1dd2ef612b93`. `git ls-remote origin` and an explicit fetch of both remote refs found the supplied tips. The base checkout was clean at `64b09e3c4df84e3ab8984543a25a497ecd58ca04` before fetching. The integration uses its own worktree and branch.

The bridge retains M3's minimum length and native input constraints in the scanned field and its fingerprint. M4 retains document targeting, accessible control descriptions, protected option redaction, and native pre-write and post-event checks. The side panel keeps its approval binding to the exact value, evidence, field, vault revision, tab, document, and application session. Sonnet resolved the bridge in a separate detached worktree. Haiku audited the main and M4 evidence read-only. Neither worker ran acceptance tests. The lead reviewed both parents and reran the named regressions on the combined SHA.

| Gate | Command and result |
| --- | --- |
| Environment | Playwright `v1.58.2-noble` on Ubuntu 24.04.3 LTS, Node `24.13.0`, pnpm `11.25.0`, CPython `3.12.3`, uv `0.13.10`. |
| Install and static checks | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, and `pnpm --filter @application-agent/contracts schema:check` passed. The container trusted the host CA bundle for package downloads. |
| Prototype and Vitest | `pnpm test --maxWorkers=2` passed 5 prototype and 395 Vitest tests across 20 files. The 10,000-fact retrieval p95 was 92.21 ms on the passing run. Earlier runs produced 394 and 393 Vitest passes, with five-second encrypted-vault timeouts in two different cases and one retrieval p95 of 288.14 ms. The final exact command passed without a timeout or threshold change. |
| API | In `apps/api`, `uv sync --locked` and `uv run --locked pytest` passed all 114 tests. `uv run --locked pytest tests/test_chatgpt.py` passed all 6 cases. Upstream traffic was mocked. |
| Chromium | `pnpm build` and `pnpm exec playwright install chromium` passed. `pnpm test:e2e --workers=1` passed all 23 cases in 1.5 minutes. The 100-control bridge scan p95 was 29.60 ms. The four named specs reran with `--workers=1 --reporter=list` and passed all 18 cases in 1.1 minutes. |
| ZIP | `python3 scripts/package-extension.py`, `python3 -m zipfile -t dist/application-agent-chrome.zip`, and `sha256sum dist/application-agent-chrome.zip` passed. SHA-256 `ae5b046a8f7a6f670906e8dbb9b71daf9db956051051c8e77f0eab2a8954c43c` matched the Windows copy. The extracted ZIP matched the build output byte for byte. Build warnings concerned dependency annotations and large chunks. |

The ZIP has seven entries and a root `manifest.json` for Application Agent `0.1.1`, MV3, minimum Chrome `116`. The worker is `background-0-1-1.js`, the side panel is `sidepanel.html`, and the required permissions are `activeTab`, `scripting`, `storage`, and `sidePanel`. There are no required host permissions. Optional hosts cover loopback and Greenhouse, Lever, Ashby, and Workday ATS domains. Chromium fixture grants are added only to temporary test copies.

| Task | Combined candidate observations |
| --- | --- |
| AA-030 | The synthetic lifecycle reviewed the outbound packet, checked the mocked plan connection, validated the returned response, rejected unsupported pasted text, and kept the application blank until exact approval and a separate explicit fill. The API tests separately exercised connection, consent, refresh, and disconnect with mocked transport. |
| AA-040 | Chromium rejected stale approvals after SPA navigation and same-URL reload. A second tab at the same URL required its own scan and approval. The lifecycle reopened the browser with the same test profile and reused only global memory. The frame regression filled the original same-origin frame and left the foreign and replaced frames untouched. |
| AA-041 | The scanner exposed accessible native choices and manual widgets and excluded hidden controls and honeypots. The focused scan reported required, minimum and maximum lengths, pattern, and numeric minimum, maximum, and step in the field descriptor. |
| AA-042 | The exact approved value reached React component state. The browser rejected stale, moved, replaced, invalid, and populated controls. The Greenhouse batch filled its first approved field, preserved the value the site handler set in the other approved field, and reported the partial failure. Stale, protected, and unapproved controls received zero writes. Existing answers survived. The fixture observers recorded zero submissions, certifications, attestations, and file chooser openings. |
| AA-044 | All four synthetic ATS routes wrote their one approved native answer. Greenhouse location, Lever policy identifier, Ashby attachment path, and Workday voluntary disclosure stayed manual. Custom widgets and file controls remained manual. The fixture source and each generic fallback exercised the same authored markup. |

### Worker lifecycle and Windows toolbar

A separate Noble Chromium Greenhouse regression stopped and started the MV3 worker from `chrome://serviceworker-internals/`. Its controls showed the stopped and running states. A new tab at the same fixture URL stayed blank and inherited no approval. The original tab required another scan and approval after switching back. The usual same-URL reload and exact approved fill checks then passed. This run used the Greenhouse fixture copy and its single fixture origin grant. The two earlier DevTools protocol wake attempts timed out, and the alternate Xvfb toolbar harness did not finish.

Windows Chrome for Testing `145.0.7632.6` loaded the extracted ZIP in a fresh signed-out profile with the Application Agent toolbar action pinned through that profile's preferences. Chrome displayed **Start** after **Stop**, and **Stop** after **Start**, on the exact packaged worker registration in `chrome://serviceworker-internals/`. The extension reported an empty origin grant list and the local fixture's target field remained blank. The desktop control bound the correct window title but refused control with `window id 395922 no longer belongs to Chrome; current owner is Chrome`. The native harness timed out waiting for a real toolbar click. There was no user-observed toolbar step reported. Windows activeTab grant, current-tab scanning, and approval invalidation after a same-URL reload and tab switch remain open.

### Live ChatGPT plan

The user authorized one packet for a local synthetic project question. The candidate rendered the outbound review with one confirmed excerpt, “I maintained the sample inventory for the Atlas demo,” and no writing sample. The companion ran on WSL from the exact candidate archive with locked dependencies, bound to `127.0.0.1:8000` and used `--no-proxy-headers --no-access-log`. A Windows application control policy blocked the native Python venv executable. A separate browser test copy had a loopback-only grant. **Continue with ChatGPT** opened the OpenAI sign-in page. No consent callback was observed in the five-minute authorization window. No live draft request was attempted. Account connection, response validation, and separate fill approval remain open for the live gate.

### Authorized live ATS

The user authorized the exact Greenhouse, Lever, and Ashby test form URLs below. Playwright ran the three checks serially on Windows Chrome for Testing 145.0.7632.6 with fresh profiles. Each test copy used the candidate package with a grant scoped to the target host. The packaged manifest retained its original permissions. Only the exact synthetic name was approved and filled. The event observers recorded one input and one change on that field and zero clicks, submissions, or file chooser openings. The network guard blocked mutations. Ashby needed two read-only job metadata requests to render its form, so the harness allowed those operations during load and blocked mutations during filling.

| Adapter | Live observation and unsupported controls |
| --- | --- |
| Greenhouse | `First Name` received `Jordan`. Manual rows covered Country, Location (City), School, Degree, Discipline, start and end month, years of related experience, shifts, work authorization, gender identity, racial/ethnic background, sexual orientation, transgender identity, disability, veteran/armed forces status, Gender, Hispanic/Latino identity, Veteran Status, and data retention consent. Résumé, cover letter, and work-sample attachments, cloud file controls, manual upload text, geolocation, and education row creation stayed manual. [JT Myles Test 2](https://job-boards.greenhouse.io/jobtargetintegrationsandbox/jobs/8199443003) |
| Lever | `Full name` received `Jordan Example`. Manual rows covered two pronoun controls, eleven unlabeled fields including seven selects, gender, race, veteran status, disability status, and future-job contact consent. The résumé upload stayed manual. [Sample Application Posting](https://jobs.lever.co/leverdemo-8/01477f52-7e78-4aa9-bdf2-85c7d6a5cd8b/apply) |
| Ashby | `Name` received `Jordan Example`. The panel exposed no manual rows on this form. The raw form had two file inputs, one labeled Résumé, and one unlabeled checkbox outside the fill review. The file controls and checkbox received no writes. [Christa Test Job](https://jobs.ashbyhq.com/brighthire-sandbox/271829e3-b51f-4304-8e04-c7627d807707/application) |
| Workday | The local adapter fixture passed. The live gate remains open pending an exact authorized Workday test form. |

### December 4 continuation

The integration branch started at ledger commit `59d9813437e04c4e54ea6fbcf592c3cba91c60c7`. Only `BUILD_PLAN.md` and this ledger differ from the product candidate `7da59b176d1a51dbd8e3f43473e4b776897f7335`. Both published refs matched the merge parents listed above. The Windows ZIP and Noble ZIP matched SHA-256 `ae5b046a8f7a6f670906e8dbb9b71daf9db956051051c8e77f0eab2a8954c43c`. All seven entries of the Windows unpacked extension matched the ZIP byte for byte. All 150 candidate source files in the Noble test checkout matched their Git blobs after normalizing CRLF line endings.

| Fresh check | Observed result |
| --- | --- |
| `pnpm test:e2e tests/e2e/browser-controls.spec.ts tests/e2e/frame-controls.spec.ts tests/e2e/ats-controls.spec.ts tests/e2e/lifecycle.spec.ts --workers=1 --reporter=list` | 18 passed in 47.6 seconds in the Noble acceptance container, including the synthetic Workday native write and manual handling. |
| `uv run --locked pytest tests/test_chatgpt.py` from `apps/api` | 6 passed in 1.38 seconds with mocked upstream transport. |
| `scripts/smoke-native-chrome.mjs` on Noble with the exact extracted ZIP | Chrome 145.0.7632.6 loaded the fixture. The harness exited with an unsettled top-level await while waiting for the side panel. The historical native Linux pass remains recorded above. |

| Remaining gate | Status | Observed evidence and next condition |
| --- | --- | --- |
| AA-040 Windows | Blocked | Direct observation confirmed the isolated Chrome for Testing 145.0.7632.6 profile, one Greenhouse fixture tab, a blank target, and no side panel at preflight. Windows Computer Use identified the fixture window but returned `window id 395922 no longer belongs to Chrome; current owner is Chrome` on both selection attempts. The three-minute watch ended without a side-panel target or a user-reported click. A real pinned-icon click and the subsequent grant, scan, reload and second-tab checks still need observation. The earlier Windows worker Stop/Start pass remains recorded above. |
| AA-030 live ChatGPT plan | Blocked | Loopback health returned `{"status":"ok"}`, the project fixture returned HTTP 200, and the one-attempt marker was absent. A fresh local candidate preflight scanned one field, verified the outbound preview contained exactly the authorized Atlas excerpt with zero writing samples, and observed a blank form and disabled fill. Fresh sign-in requires the user to be ready to complete plan consent. The single live attempt remains unused. The synthetic AA-030 backlog criterion is already checked. |
| AA-044 live Workday | Blocked | The Workday adapter fixture passed again. Exact Workday test URL authorization is pending. The live supported write and unsupported widgets remain unobserved. The three previously authorized live adapter checks stand. |

### Generic application and Tesla example

Initial Windows Chrome for Testing probes returned HTTP 403 or an empty page. The regular desktop Brave session later opened the exact posting and its linked Personal Information step for requisition 291830. [Tesla posting](https://www.tesla.com/careers/search/job/291830)

A disposable copy of the exact ZIP used a single test-only origin grant and a routed synthetic form on a hostname outside the ATS list. The generic scanner proposed the confirmed full name and preserved an existing city. Eligibility, the custom office combobox, and the file input stayed manual. An email input with `autocomplete="email"` and the label `Contact e-mail (personal)` stayed unknown despite a confirmed `Email` fact. The panel’s exact-question clarification then resolved it for the current application. Both native inputs stayed blank until separate exact approvals and explicit fills. The observer recorded one input and one change per approved field and zero click or submit events.

The local generic matching update uses agreement between the native input type, accessible label, and an unqualified HTML autocomplete token for full, first and last names, email, and phone. It preserves the site label in the review and keeps conflict and scope checks on candidate facts. The new browser regression first failed because the unrecognized label produced an unknown answer. It passed after the change and covered missing or contradictory metadata, reference and protected contexts, conflicting evidence, and metadata changes after scanning.

`pnpm typecheck` and `pnpm lint` passed on Windows. `pnpm test --maxWorkers=2` passed five prototype and 395 Vitest tests on Windows. `pnpm test:e2e --workers=1 --reporter=list` passed all 24 browser tests in the separate Noble build copy.

The successor ZIP `dist/application-agent-chrome-generic.zip` has SHA-256 `50ed33387e25a067d421aa108954b88fc27f0368b7464cd96a31f81797f86e89`. A Windows Chrome for Testing smoke used a disposable copy with a single synthetic origin grant. The normal side panel proposed the saved email under the unfamiliar site label. The name-only fill left email blank. Separate exact approval and **Fill approved** wrote the email. The existing city stayed intact and the test recorded only the approved input and change events. The original integration ZIP remains available for the live acceptance gates.

### Tesla live Personal Information step

**Pass for the authorized Step 1 check.** In an isolated Windows Brave profile, a test copy of the generic ZIP with a single Tesla origin grant scanned eight live fields. Legal First Name and Legal Last Name matched explicitly confirmed legal-name facts. Phone Number and Email resolved. Middle Name (Optional), Preferred Name (Optional), Contact Phone Type, and Country/Region of Residence stayed unknown with the corresponding confirmed facts. None of these four controls supplied an autocomplete token. [Tesla application](https://www.tesla.com/careers/search/job/apply/291830)

The resolver now matches those four label variants to the corresponding confirmed facts while preserving exact per-question scope and handling conflicts. The added regression failed on the middle-name label before the change. It now passes for both optional names and both native selects. Ordinary first and last names remain distinct from legal-name facts. A general country answer remains distinct from country of residence.

The updated local ZIP `dist/application-agent-chrome-contact-forms.zip` has SHA-256 `3acfe3547e5c6e0ebcd15d5275a818a8410e20b0306a0238d3b2a7281de61428`. Its live review proposed eight verified answers in the disposable Brave profile. The user authorized one synthetic Preferred Name write. The harness disabled browser networking and blocked HTTP requests before the exact approval and **Fill approved**. The field stayed blank through approval. The fill wrote only `Jay` to Preferred Name and generated one input event and one change event. Both events targeted that field. The guard blocked one HTTP request. All other fields stayed blank, with zero form clicks or submissions. The phone country-code button, profile link action, résumé picker, and Next stayed manual. The check ended on Step 1 of 4. Later steps remain unverified.

The final build passed lint, typecheck, five prototype tests, 396 Vitest tests, and all 24 browser tests. The six mocked ChatGPT provider regressions also passed. ZIP integrity passed and its manifest matched the original candidate.

### Handshake showcase build

The local showcase ZIP `dist/application-agent-chrome-showcase.zip` has SHA-256 `ce25ceb8e0f9e1d6a0fd9a97e33687a89daece6661702117a1240c28ccf0cb5f`. It retains the contact matching changes and updates the scan controls, action hierarchy, focus indicators, and evidence cards. Lint, typecheck, and all 24 browser tests passed on this revision.

The demo ran the [reviewer walkthrough](SHOWCASE.md) on a disposable, synthetic fixture. It confirmed a blank form through review and exact approval, one name fill, a local CAD draft with one confirmed excerpt, and a separate approved written answer fill. It also checked for horizontal overflow at a 320-pixel side panel width. No application submission occurred. The capture used a synthetic fixture-only grant.

The user deferred the exact Windows Chrome toolbar check and reported that no authorized Workday test URL was available. Both gates remain blocked. For live ChatGPT plan acceptance, the user reported accepting plan usage. The companion reported disconnected and the one-attempt marker stayed absent. No live draft packet was sent during that sign-in attempt.
