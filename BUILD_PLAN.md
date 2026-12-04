# Application Agent — implementation backlog

Status: local development build. Checked tasks have acceptance evidence in [docs/VERIFICATION.md](docs/VERIFICATION.md). Unchecked tasks can have partial implementations and still have open acceptance criteria.

## Product scope and completion
First release: one applicant, desktop Chrome, local-first persistence, document ingestion, evidence-based application answers, one-at-a-time clarification, review and autofill, tailored résumé and prose drafting. Connected drafting defaults to authorized ChatGPT plan usage through the local service, with explicit API-key billing available. Offline drafting and manual ChatGPT prompt handoff are also supported. Never submit applications, certify statements, bypass CAPTCHA, or infer protected/eligibility answers. Cloud accounts and sync are later, optional. No real applicant data in Git.

## Execution order
M0 → M1 → M2 → M3 → M4 → M5 → M6 → M7; M8 optional after M7. M3 and M4 can proceed in parallel after shared contracts stabilize. Each task gets a small PR, tests, docs, and a reproducible demo; use task IDs in commits. Suggested estimates are engineering effort, not commitments: M0 1–2 days; M1 3–5; M2 4–7; M3 4–7; M4 5–10; M5 4–7; M6 5–8; M7 5–10; M8 8–15. Total 31–56 engineer-days before optional cloud work, contingent on real-site compatibility.

## M0 — Repository and contracts
- [x] AA-001 Bootstrap pnpm workspace, WXT React/TS MV3 extension, shared Zod contracts, strict TS, lint/format and Vitest. Add build, test, lint, typecheck commands. AC: clean checkout builds unpacked extension; CI green.
- [x] AA-002 Add Python FastAPI service scaffold, uv dependency lock, Pydantic models, pytest and local docker compose for future Postgres. AC: health endpoint and schema checks; extension can run without service.
- [x] AA-003 Migrate v0.1 logic/fixtures into new modules; inventory known limitations and regression tests. AC: parity for deterministic field matching, sensitive fields, review, no overwrite, unknown questions; no private fixtures.
- [x] AA-004 Define shared versioned schemas for facts, sources, spans, application sessions, fields, proposals, clarification, provider jobs and approval. Generate/check JSON schemas across TS/Python. AC: invalid/unknown versions rejected; synthetic roundtrip tests.
Exit: installable scaffold, typed contracts, reproducible CI.

## M1 — Applicant knowledge base (depends M0)
- [x] AA-010 Implement Dexie repository and migrations, atomic transactions, stable UUIDs, revision counters, owner partition and repository interfaces. AC: restart persistence, rollback and migration tests. [Acceptance evidence](docs/VERIFICATION.md#aa-010-encrypted-vault-acceptance)
- [x] AA-011 Build onboarding wizard for contact, education, employment, projects, research, leadership, achievements, skills, preferences and availability; optional skip. No inferred values. AC: resume later, clear incomplete states, edit/delete. [Verification](docs/VERIFICATION.md#aa-011-and-aa-012-onboarding-and-fact-correction-acceptance)
- [x] AA-012 Fact editor and source viewer with per-claim evidence excerpt, status, scope, date, sensitivity, sharing consent, expiry, supersedes. AC: conflicting facts prevent reuse; correction invalidates downstream approval. [Verification](docs/VERIFICATION.md#aa-011-and-aa-012-onboarding-and-fact-correction-acceptance)
- [x] AA-013 Story bank (situation, task, action, result, exact role, metric, supporting facts), completeness view and direct follow-up. AC: missing result stays missing; no inferred role.
- [x] AA-014 Export/import versioned encrypted backup, schema/size validation, preview/merge conflict resolution, delete all with confirmation. AC: encrypted roundtrip; corrupted/wrong-password backup fails safely.
- [x] AA-015 Capture confirmed manual answers through extension UI, distinguish global/employer/job/question/never reuse, explicit consent; never keylog. AC: second application retrieves approved global fact, job answer never leaks to other job.
Exit: searchable, editable, persistent evidence store; applicant can inspect every fact.

## M2 — Ingestion and retrieval (depends M1)
- [x] AA-020 Import TXT/MD locally; PDF/DOCX via bundled parsers where feasible or consented local backend (PyMuPDF/python-docx); file magic, max size, extraction timeout, page/paragraph locators, SHA-256 dedupe. AC: synthetic multi-column resume, scanned PDF flagged no text, malformed docs rejected, no external fetch.
- [x] AA-021 Parse résumé into candidate claims, source spans with offsets and literal quotes; show confirmation queue before admission. AC: every claim traceable; numbers/dates exact; never accept model output automatically.
- [x] AA-022 Ingest essays separately as voice samples; candidate biographical leads require explicit confirmation. Notes and prior generated drafts not trusted. AC: essay-only claim cannot satisfy a factual field.
- [x] AA-023 Build canonical field aliases, entity/experience lookup, lexical ranking and optional embedding adapter. Filter trust/scope/expiry/sensitivity before ranking; exact structured fields bypass AI. AC: top-k gold retrieval test, contradictory entries surfaced, no cross-owner results.
- [x] AA-024 Onboarding interviewer asks one prioritized unanswered question; save only explicitly confirmed answers. Track skipped/declined, re-ask expired facts only. AC: applicant can stop/resume and no duplicate questions.
Exit: upload, extract, verify, retrieve, correct and reuse.

## M3 — Agent pipeline (depends M0–M2)
- [x] AA-030 Provider interface with deterministic offline drafting, manual ChatGPT copy/paste JSON, and connected drafting through the authenticated local service. ChatGPT plan sign-in is the connected default. API-key billing is an explicit service option. AC: synthetic connection and provider tests, explicit outbound review, and provider credentials kept in the local service. [Acceptance evidence](docs/VERIFICATION.md#aa-030-chatgpt-plan-drafting)
- [x] AA-031 Field classification and deterministic resolver; classify personal, education, experience, preference, eligibility, sensitive, narrative and manual. AC: exact options/limits respected, uncertain types abstain.
- [x] AA-032 Orchestrator creates bounded evidence packets per field, drafts with strict output schema, validates claims and source spans, rejects unsupported/contradictory statements; no model write privileges. AC: bogus ID, mismatched quote, invented metric, duplicate field, stale revision rejected.
- [x] AA-033 Clarification state machine: unknown with reason + one exact question, answer confirmation, save scope, invalidate old drafts, rerun dependent fields only. AC: no unknown auto-filled and no false verification.
- [x] AA-034 Job description parser extracts requirements with literal snippets, labels required/preferred, separates employer statements from applicant evidence. AC: no employer language becomes applicant claims.
- [x] AA-035 Review UX with per-field provenance, draft edits, approve, reject, unknown/manual counters, explicit sending and fill actions. AC: edits need revalidation; no auto-submit.
Exit: end-to-end synthetic app generates grounded answers and learns approved facts.

## M4 — Browser automation (depends M0 contracts, integrates M3)
- [ ] AA-040 MV3 background and side panel; typed message protocol, activeTab/scripting minimum permissions, session keyed by tab+frame+document+job, navigation invalidation. AC: tab switches and service worker restarts do not leak answers.
- [x] AA-041 Generic scan for input, textarea, select, radio/checkbox groups, contenteditable, ARIA combobox; accessible label hierarchy, required/options/pattern/min/max/maxLength, existing values, visible enabled only. AC: synthetic accessible and malformed forms; hidden/honeypot excluded. [Combined acceptance evidence](docs/VERIFICATION.md#december-4-combined-m2m4-acceptance)
- [x] AA-042 Safe filler with element re-resolution and fingerprint, native setters, input/change/blur, option mapping, post-fill verification; never overwrite existing without separate consent. AC: stale/moved element fails closed, React controlled inputs updated, no submit event. [Combined acceptance evidence](docs/VERIFICATION.md#december-4-combined-m2m4-acceptance)
- [x] AA-043 MutationObserver debounced rescans, SPA transitions and multi-step application state; explicit user-permitted origins only. AC: new fields appear without losing approvals; changed fields need review.
- [ ] AA-044 ATS adapter interface and Greenhouse/Lever fixtures, then Ashby, then Workday. AC: platform fixtures and authorized live smoke tests for each adapter; unsupported widgets clearly manual.
- [x] AA-045 Frame/shadow DOM handling where permissions allow, unsupported cross-origin frames and closed roots manual; file upload via user-selected generated document, no bypass. AC: fixture coverage and no unintended origin writes.
- [x] AA-046 Optional application detection and notification on opt-in ATS origins; no scanning unrelated browsing, no background submission. AC: disabling removes listeners/permissions.
Exit: real authorized applications reviewed and populated safely.

## M5 — Writing agent (depends M2–M3)
- [ ] AA-050 Versioned writing skill loader; supplied skill used for prose, applicant samples take precedence; separate factual constraints always highest priority. AC: skill changes tracked; no fabricated anecdotes/dialogue.
- [ ] AA-051 Voice profile with observable syntax, vocabulary, rhythm, tone, recurring preferences and representative passages; no inferred identity/psychology. AC: sample viewer and applicant corrections.
- [ ] AA-052 Essay/cover-letter/short-answer generation: prompt constraints → select supported story → clarification → outline → draft → factual verification → style edit → word/char count → review. AC: unsupported details removed or requested, limits satisfied, applicant can edit.
- [ ] AA-053 Application-specific motive/preference capture; employer research supplied by applicant or authorized retrieval, source dated, no invented enthusiasm. AC: company answer not reused globally.
- [x] AA-054 Save approved prose as application artifact, not factual evidence or authentic writing sample unless independently designated by applicant. AC: no model-output feedback loop.
Exit: applicant recognizes voice; every autobiographical assertion supported.

## M6 — Tailored résumé and interview readiness (depends M2–M5)
- [x] AA-060 Role-fit map: top needs ranked and mapped to verified, confirm, interview-prep evidence, no evidence. One question at a time; await confirmation before final tailoring. AC: no-evidence explicit, no invented workaround.
- [x] AA-061 Bullet selection/rewrite: target 5–6 supported bullets (fewer when evidence insufficient), list unchanged bullets, preserve roles/dates/metrics/ownership. AC: diff and claim IDs per changed bullet; original immutable.
- [x] AA-062 Interview pack: three supported strengths if available, up to two gap-prep plans with short answer outlines, two or three supported stories or labeled incomplete. AC: no invented missing context; no false completed stories.
- [x] AA-063 Output one document in five sections: Tailored Resume, Keep Unchanged, Role-Fit Map, Interview Readiness Pack, Final Accuracy Check; separate ATS résumé-only artifact. AC: export blocked while unresolved required confirmations; explicit gaps can remain as no evidence.
- [x] AA-064 Template rendering for PDF and DOCX with selectable text, standard headings, consistent dates, no tables for core resume layout; page fit, preview, text extraction comparison and versioned export. AC: synthetic resume renders and matches approved text; no unsupported keyword stuffing.
Exit: finished reviewable pack and valid resume files.

## M7 — Beta hardening (depends M0–M6)
- [ ] AA-070 Threat model, data minimization, permissions, safe HTML rendering, CSP, message authorization and prompt injection adversarial suite.
- [x] AA-071 Provider budgets/429 handling, cancellation, local fallback, offline behavior, redacted operational logs, no raw PII telemetry.
- [ ] AA-072 Benchmark synthetic forms and claim-grounding eval; enforce release gates in SECURITY_AND_TESTING.md. Record results and failures, not marketing claims.
- [ ] AA-073 UX accessibility: keyboard, screen reader labels, focus management, empty/loading/error/unknown states, undo; onboarding and docs.
- [ ] AA-074 Package versioned signed/distributed build as appropriate, Chrome Web Store policy review, privacy disclosures, permissions rationale, update/migration tests.
- [ ] AA-075 Authorized beta on actual ATS pages, regression fixture capture without PII, issue triage and rollback. No mass auto-apply.
Exit: release candidate only if all critical gates pass.

## M8 — Optional production cloud
- [ ] AA-080 Authentication via managed OIDC/PKCE, short-lived credentials, tenant-scoped API, RLS and authorization tests.
- [ ] AA-081 Postgres schema, pgvector optional, encrypted object storage, migrations, backups, restore test; local-only mode remains.
- [ ] AA-082 Sync change log, idempotency, optimistic concurrency, tombstones, conflict resolution, consented selective sync. AC: two-device edits never silently overwrite.
- [ ] AA-083 Server-side provider keys, per-user quotas, spending limits, streaming status, encrypted transport, retention and deletion jobs.
- [ ] AA-084 Deploy on Fly.io or equivalent after architecture/security review, staging/prod separation, observability, migration rollback and disaster recovery.
- [ ] AA-085 Account export/delete, data-processing disclosures, accessibility/security reviews and incident response.
Exit: multi-user production readiness independently assessed.

## December 3 partial acceptance

- AA-023/031/033/035. An exact employment-title field reaches normal review with its current source and requires renewed approval after changes. Broader typed fields and clarification and review criteria remain open.
- AA-044. Four platform-shaped fixtures pass through the generic browser flow. ATS-specific routing and authorized live smoke tests remain open.
- AA-050/051. Session style notes can be reviewed independently of a writing sample. Persistent voice settings and broader writing criteria remain open.
- AA-070/072–075. Fresh dependency, provenance, safe-fill, package and performance evidence is available. Desktop toolbar and access prompts, full accessibility, broader accuracy, live ATS and store gates remain open.

[Exact revisions, commands and verification outcomes](docs/VERIFICATION.md#december-3-desktop-continuation)

## December 3 midday partial acceptance

- AA-010. A prototype profile containing a legacy global employer motivation now migrates with that answer local and ineligible for reuse. The packaged migration test passed consent, plaintext cleanup, restart and idempotent reimport. Broader schema upgrades and repository interface coverage remain open.
- AA-023/031/033/035. Exact `Employment organization` review uses linked current provenance and requires explicit approval before filling a native select. Broader typed fields, clarification and review remain open.
- AA-040/042/044. Packaged Greenhouse fixture coverage now includes full same-URL reload and a second same-URL tab. The user opened the Windows side panel from the toolbar and reported scan success. Desktop reload and tab isolation, worker restart, ATS-specific routing and authorized live smoke tests remain open.
- AA-052. The exact excerpt preview uses the existing validator and displays both counts. Broader supported composition and human voice review remain open.
- AA-070/072–075. The measured synthetic gates passed under the documented test conditions. Desktop permission, native picker, full accessibility, per-platform/live coverage and distribution remain open.

[Midday verification and exact package evidence](docs/VERIFICATION.md#december-3-midday-continuation)

## December 3 cloud partial acceptance

- AA-010. An unlocked session now blocks export, update, and deletion after the persisted encrypted envelope changes. A regression covers a changed revision with identical ciphertext and verifies that the stored row stays intact. Broader schema upgrade and repository interface coverage remain open. [Cloud verification](docs/VERIFICATION.md#december-3-cloud-continuation)

## December 4 native toolbar acceptance

- AA-040. Native Linux Chrome passed toolbar-only access after restart and an in-place unpacked upgrade. A same-URL reload retired approval, and a second tab needed its own temporary grant and approval. Isolated Windows acceptance remains open. [Verification](docs/VERIFICATION.md#december-4-native-toolbar-acceptance)

## Definition of done
Code reviewed, unit/integration tests added and passing, no private data, schema and docs updated, error paths exercised, deterministic fixtures, user-facing acceptance demo, release gates respected. A task is not done merely because an agent produced code. Record unsupported behavior explicitly.
