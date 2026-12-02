# Security, testing and release gates

## Threat model and controls
Assets: applicant PII, documents, confirmed facts, drafts, credentials, application history. Adversaries: malicious webpages/prompt injection, compromised dependencies, accidental cross-tab or cross-tenant leak, unauthorized local access, malformed uploads, stolen credentials. Never commit private data; repository is public. No telemetry containing form values, prompts, documents, secrets or URL query tokens. Use synthetic fixtures.

- MV3 minimum permissions; opt-in per origin for persistent detection; validate sender tab/frame/document/origin for every message. Use strict CSP, packaged scripts, escape text, no eval or remote code.
- Treat site content and imported docs as untrusted; bounded size/time, MIME/magic validation, reject macros/executable payloads, isolate parsing, no external URL resolution. Explicit permission for external processing.
- Local encryption at rest using WebCrypto AES-GCM with unique nonce, passphrase-derived key using vetted KDF with versioned parameters, authenticated metadata; key not stored alongside ciphertext, unlock UX and lock timeout. Threat limit: unlocked browser and compromised device remain risks. Prototype plaintext storage must be clearly labeled; encrypted migration before beta.
- Manual-only for passwords, SSN/government IDs, payment data, sensitive demographics, medical/disability, work authorization/sponsorship and legal attestations; default no storage/no external transmission. Unknown classification fails closed. Never sign, submit, bypass CAPTCHA, or violate site's assistance rules.
- Source-level and fact-level sharing consent; preview outbound packet; scope/expiry filtering before model calls. Do not expose API keys in browser code, logs or backups. Server secrets managed securely; quotas/timeouts and auth.
- Cloud: TLS, tenant isolation, RLS, encrypted backups, short-lived auth, token revocation, deletion cascades and backup retention documented; no cross-account access. Implement incident response and restore tests before cloud launch.
- No ChatGPT cookie/session scraping, private endpoints or direct subscription memory assumptions. Manual handoff clearly described; provider retention is separate from local deletion.

## Testing matrix
Unit (Vitest/Pytest): canonical matching, typed options/date formats, source span exactness, scope/expiry/conflicts, revision invalidation, unknown/sensitive, schema rejection, limit enforcement, word counts, model output validation, migration and encryption.
Integration: import PDF/DOCX/TXT fixture → candidate claims → confirm → retrieve; clarify → save scoped fact → subsequent job retrieval; fake provider timeout/cancel/malformed JSON/429; backup import/export/corruption; API auth/RLS if enabled.
Browser (Playwright Chromium): standard fields, radio/checkbox, React controlled widgets, aria combobox, shadow DOM, frame permissions, dynamic required fields, SPA navigation, multiple tabs, worker restarts, prefilled values, hidden/disabled fields, stale fingerprints, no submit events. ATS synthetic fixtures per adapter and consented live smoke tests; no live application submission.
Writing/resume: synthetic gold evidence, unsupported metric/title/motive, missing STAR story, prompt constraints, prose factual regression after style edit, role-fit labels, PDF selectable-text extraction, DOCX content, one-document pack. Human voice evaluation against authentic sample only with consent.
Security: malicious page/source instructions, fake evidence IDs, valid ID but irrelevant quote, script injection, message spoof, cross-origin and cross-owner leakage, secret scanning, dependency review, oversized/malformed imports, deleted sources and stale drafts, no data in logs.
Accessibility: keyboard only, focus order, screen-reader labels, status announcements, contrast and error recovery.

## Proposed release thresholds (targets, not measured results)
Create frozen synthetic eval corpus: >=100 labeled fields across supported platforms, >=50 factual/unknown/adversarial prompts, >=20 role-fit/writing examples; include negative cases, conflicting/expired facts and sensitive fields. Hold out fixtures from prompt development.
- Zero fabricated factual claims accepted in gold adversarial corpus; report human-reviewed unsupported-claim rate separately.
- 100% unknown/sensitive/declined fields blocked from autofill in fixtures; zero unapproved writes/submissions or cross-scope leakage.
- >=95% correct fill among supported, unambiguous approved standard fields; report per adapter and abstention rate, not all-site coverage.
- >=90% top-5 evidence retrieval recall on labeled eligible cases; exact identity fields must resolve deterministically.
- 100% accepted proposals have valid provenance; human reviewers independently check entailment.
- All critical unit/integration/E2E/security gates green; no unresolved critical/high security findings.
- Proposed performance: local scan p95 <1s on bounded 100-field synthetic fixture; local lookup p95 <200ms for 10k facts on documented reference hardware; provider time measured separately. No silent hangs; cancellation and retry UX.
- Backup/restore and migration verified, user can export/delete; clear limits for external provider data.

CI: locked installs, lint, typecheck, unit, API tests, build, Chromium fixture tests, schema contract checks and secret/dependency scans. Run only synthetic data in CI. Publish test summary and extension artifact; live ATS/API tests opt-in with test credentials. Do not mark release ready until manual review and known limitations documented.
