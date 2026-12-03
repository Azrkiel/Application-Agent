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
- Retrieval fixture `packages/agent-core/src/retrieval.eval.test.ts` found all 20 labeled eligible records in the top five for controlled lexical queries. Entity lookup, real postings, and timing targets for 10,000 facts remain open.
- Chromium fixtures observed zero unintended writes, submissions, or scope leakage in the exercised scenarios. Release-wide accuracy and performance benchmarks across real ATS pages remain open.

## Release gates still open

| Requirement | Current limit and exact unblock condition |
| --- | --- |
| Knowledge base and migration | Storage encrypts a versioned vault as one atomic record. The onboarding and story bank use confirmed facts. Typed experience records link revisioned, explicitly confirmed facts without broadening scope. Add richer experience retrieval, broader corrective editing and cross-vault merging before accepting the remaining memory rows. |
| Browser and accessibility | Native text, textarea, simple selects, radio groups, and a single optional checkbox are supported. Ambiguous comboboxes, contenteditable, multi-option checkboxes, closed shadow roots, cross-origin frames and file inputs require manual work. The panel flags observed form changes and refreshes on request, retaining approval only for unchanged controls and exact proposals. Add automatic incremental refresh, platform fixture coverage, assisted file selection and keyboard/screen-reader verification. |
| Writing and interviewing | Production supports extractive drafts. Full style-profile review, longer-form outline/revision workflows, applicant draft edits with revalidation, and reusable story selection in interview exports still need coverage or implementation. |
| ATS and provider | Supply authorized ATS test pages/accounts and explicit permission to scan and enter synthetic values. Supply a separately authorized OpenAI API key and approved billing budget to exercise the live loopback workflow. Keep every test application unsubmitted. |
| Distribution and measurement | Verify hosted CI for the published head, audit all dependencies for the release, measure browser fill and timing on wider fixtures, complete manual security and accessibility review, and obtain authorization for any store listing or public deployment. |

Use the documented development build and synthetic fixtures for further testing. The checkboxes in the ledger track individual acceptance, while the milestones depend on all their exit criteria.

The locked Python runtime dependency list was audited with `pip-audit 2.10.0`. It reported no known vulnerabilities. A targeted secret pattern scan of tracked source found no matching keys or tokens.

## December 3 continuation

Local lint, strict TypeScript, production build, and the combined synthetic suite passed. The combined suite ran 5 prototype, 338 Vitest, and 9 Chromium tests. Chromium now verifies that an experience retains its imported source, that a duplicate backup restores to a second owner-isolated vault, and that a newly added form field appears after refresh without changing the exact unchanged approval. The local packaged ZIP passed archive validation. SHA-256 `b806fab1238bdb78e64eb8337a6e4d4430a2552ecc06c6d8e5d77616a440c6b8`.
