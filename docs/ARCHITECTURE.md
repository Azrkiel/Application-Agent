# Architecture and engineering contracts

## Proposed stack
WXT + React + TypeScript + MV3, Tailwind/shadcn UI, Dexie/IndexedDB, Zod; optional FastAPI/Pydantic service, PostgreSQL/pgvector, PyMuPDF/python-docx, managed OIDC, Fly.io; Vitest, pytest, Playwright, GitHub Actions. Pin versions at implementation time. No claims about newest API capabilities; verify official documentation before integration.

## Repository layout (target)
apps/extension/entrypoints/{background,sidepanel,content}; apps/extension/src/{ui,storage,scanner,filler,adapters,session}; apps/api/app/{routes,services,auth,models,providers,ingestion}; packages/contracts; packages/agent-core/{retrieval,resolve,validate,clarify,writing,tailor}; packages/fixtures; skills/writing; docs; tests/e2e; .github/workflows. Keep initial prototype under prototype/ or migrate explicitly. The browser layer may depend on agent-core/contracts, never vice versa. Storage/provider interfaces allow mock adapters.

## Data flow
1. Applicant imports document locally or explicitly consents to processing. Extract text/spans; candidate claims reviewed.
2. User opens application; explicit scan or opt-in supported origin. Content script returns only form descriptors and relevant visible job context.
3. Background verifies message sender/tab/frame/origin/document and tracks session. Side panel calls deterministic resolver; retrieve eligible evidence for unresolved fields.
4. Agent receives scoped data packet and strict output schema. Result is untrusted draft. Validator checks evidence, values, session revision. Missing or uncertain → clarification.
5. Applicant confirms new fact and reuse scope; transaction increments revision; affected drafts invalidated.
6. Applicant approves exact proposal; safe filler re-resolves fingerprint, checks constraints and current value, sets native field value, dispatches appropriate events, reads back. User submits independently.
7. Record local application artifacts and approval audit, not raw browsing history.

## Connected drafting with a ChatGPT plan

The side panel offers offline drafting, manual ChatGPT handoff, and connected drafting. The optional loopback service defaults to ChatGPT plan usage. API-key billing requires the operator to select `APPLICATION_AGENT_DRAFT_PROVIDER=api-key` and configure a server-side key.

1. **Connect.** The panel requests loopback access and authenticates to the service with a local token. The service starts the official OAuth flow in the browser. The user authorizes plan usage and OpenAI returns to the loopback callback. The service validates the callback state, PKCE exchange, and signed identity, then stores and refreshes the OpenAI credentials locally. The panel receives connection status and the verified account, and can disconnect the local session.
2. **Send a draft request.** The panel requires the applicant's confirmation that the application permits assisted writing, checks evidence sharing consent, and previews one field's packet. The applicant confirms the send for the displayed provider and account. The service rejects a changed connection and streams eligible requests to the public Responses API using the authorized ChatGPT account with `store: false`. An interrupted stream or plan error ends the draft request.
3. **Review and fill.** The service accepts only a completed, bounded response. The panel independently validates the exact evidence and current revisions, then presents the draft for review. The applicant approves the exact answer and separately chooses **Fill approved**. The applicant submits the application.

The loopback endpoints are `POST /v1/provider/status`, `POST /v1/chatgpt/connect`, `GET /auth/callback`, `POST /v1/chatgpt/disconnect`, and `POST /v1/draft`. The OAuth callback is bound to a pending loopback authorization. The extension uses its local token and permitted origin for the service endpoints. [Local service setup](../apps/api/README.md#optional-connected-drafting) · [OpenAI plan usage](https://developers.openai.com/siwc/token-sharing-open-source)

## Data model
All records have UUID, ownerId, schemaVersion, createdAt, updatedAt, revision, optional deletedAt; single local owner initially. Store ISO timestamps; distinguish date-only and precision. No mutable primary evidence hidden in model text.

| Entity | Fields / constraints |
| --- | --- |
| SourceDocument | kind resume/essay/notes/other, title, contentHash, parserVersion, rawRef, text, importedAt, sharingConsent; immutable versions |
| SourceSpan | sourceId, sourceRevision, page/paragraph, start/end offsets, quote; exact text match |
| Fact | canonicalKey, typed value, units, entityId, state candidate/confirmed/contested/superseded/declined, scope, sensitivity, sourceSpanIds, confirmationId, observedAt, validUntil, supersedesId |
| Experience | organization, title, start/end dates with precision, factIds; fields may be unknown |
| Story | situation/task/action/result/role/context fact IDs, missingParts, status |
| WritingSample | sourceId, authenticApplicant flag, permitted use, style notes; not factual admission |
| Preference | canonicalKey, value, scope, confirmedAt, validUntil |
| Application | origin, platform, stable external jobId or local ID, company/title, job description revision, status, createdAt; strip URL tokens |
| Field | sessionId, frameId, documentId, fieldId, label, type, options, constraints, existingValuePresent, fingerprint, sensitivity, required |
| Proposal | fieldId, fieldRevision, memoryRevision, status, value, claimEvidence, reason, clarificationId, provider/prompt version |
| Clarification | canonicalKey, question, fieldIds, blockingReason, state, answerFactId |
| Approval | proposalId, proposalHash, fieldFingerprint, sessionId, approvedAt, revokedAt |
| Artifact | applicationId, kind, content/ref, evidence IDs, promptVersion, approval state |
| AuditEvent | action, targetId, result, timestamp; metadata only; no raw secrets |

Scopes: global, employer, application, exact question, never. Global values still expire; exclude stale facts and conflicts. Same canonical key may have multiple valid scoped values. Do not choose conflicting values on model confidence. Sensitive policy independent of scope. Store raw documents separately from derived indexes and delete derivatives on removal.

Indexes: owner+canonicalKey+state, owner+scope, owner+applicationId, owner+sourceHash, sourceId+revision, proposal session+field, optional vector owner-filtered index. Migration transactions and backup schema validation required. For cloud, every FK carries tenant ownership or verified tenant join; row-level security defense-in-depth. Sync via revisioned change log and tombstones; never last-write-wins for conflicting facts.

## Contracts (conceptual TypeScript)
    type Scope = {kind:'global'} | {kind:'employer'|'application'|'question', id:string} | {kind:'never'};
    type FieldStatus = 'verified'|'draft'|'unknown'|'manual'|'existing'|'conflict';
    type Evidence = {factId:string; factRevision:number; spanIds:string[]; claim:string};
    type Answer = {fieldId:string; status:FieldStatus; value:string|null; evidence:Evidence[]; reason:string; question?:string};
    type ScanResult = {sessionId:string; documentId:string; revision:number; fields:FieldDescriptor[]; jobContext:string};
    type FillResult = {fieldId:string; outcome:'filled'|'stale'|'blocked'|'unsupported'|'failed'; reason?:string};

Unknown/manual/conflict must have null value and no fill approval; draft needs valid evidence and review. Verified means deterministic match to a confirmed, current fact, not externally verified truth. Existing value can be shown locally but not exported without consent. Hash exact proposal+revision+field fingerprint into approval; invalidate on any dependency change.

Interfaces: MemoryRepository CRUD+transaction+search+revision; Retriever(query, scope, policy)->EvidencePacket; ModelProvider.generate(schema, packet, signal)->untrusted JSON; Validator.validate(packet, output)->accepted drafts or issues; ATSAdapter.detect/scan/fill; Exporter.render(approved artifact)->bytes. No provider can mutate storage, execute page code, submit, or issue arbitrary browser actions.

## API (optional)
GET /health; POST /v1/ingest (consented document upload, bounded size, parse job); GET /v1/jobs/{id}; DELETE /v1/jobs/{id}; POST /v1/draft (validated minimal packet, idempotency key, deadline); POST /v1/sync/push, GET /v1/sync/pull?cursor=; GET /v1/profile/export; DELETE /v1/profile. Derive owner from authenticated token, never trust body owner. Use 400/401/403/409/413/422/429/503, stable machine error codes and redacted request IDs. Streaming optional; cancellation stops job where supported. Model key server-only. Local parsing can run in a loopback service with random auth token and strict origin check, not unauthenticated public binding.

## Browser details
Use activeTab for explicit scanning; optional host permissions per supported site for proactive detection. No all-URLs default, no arbitrary remote scripts. Label resolution: associated label, aria-labelledby, aria-label, group legend, nearby text as low-confidence fallback; never use placeholder alone for ambiguous label. Capture type/options/limits and stable locator candidates. Do not persist page selectors containing tokens. Group radios by form/name, checkboxes by group context. Revalidate on DOM mutation/navigation. Cross-origin frames require separate consent; inaccessible fields manual. Content script isolated world; no eval or page-provided code. Use synthetic input events as supported and verify actual value; do not click submit/next, signatures, certifications or CAPTCHA.

## State machine
discovered → scanned → resolving → review (known/draft/unknown/manual/existing) → clarifying → resolving → approved → filling → filled/failed/stale → user-submitted (manual status). Cancel from any step. Keep unknown/manual visible; partial fill allowed only for individually approved safe answers. Session revision invalidates stale actions.

## Decisions and tradeoffs
Local-first reduces cloud exposure and cost; sync adds complexity. Deterministic resolver before AI minimizes latency and hallucinations. No automatic submission. Typed orchestrator over autonomous swarm: smaller trust boundary and reproducible tests. Embeddings are optional, not truth. Offline drafting and manual ChatGPT handoff remain available when no connected provider is configured. Start with generic forms and two simple ATS adapters, then add complex sites with fixtures.

## Development build decisions

- **Vault.** The Chrome panel stores one authenticated encrypted entry per owner in IndexedDB. The entry contains facts, source bytes and spans, interview/story state and approved written artifacts. The session uses a storage interface for reads and atomic compare-and-write or delete operations. The comparison includes all envelope fields. New vaults, confirmed restores and successful saves write v2 envelopes with a vault-specific authentication label. Opening a v1 vault only reads it. The first successful save upgrades its envelope in the same transaction as the change. Existing v1 backups still restore, and extension builds that support only v1 require a v1 backup. Retrieval indexes are currently computed from the decrypted snapshot.
- **Drafts.** The production providers return a bounded one-field packet. Current validation accepts only exact confirmed evidence excerpts in their original order within the response, or an explicit abstention. Structured ChatGPT paste and the optional loopback API go through the same validator. Essay samples and the writing skill guide selection without supplying factual authority.
- **Browser.** Explicit scanning injects a packaged bridge through Chrome scripting. Each approved field remains bound to its scanned element, document, application URL and the vault revision. Native controls in open shadow roots and accessible same-origin frames have separate identity checks. Optional ATS badge detection uses only recognized job URLs.
- **Distribution.** The WXT production build runs without Python. Connected drafting uses the separately started Python loopback service. The Chrome ZIP contains the unpacked manifest at its root and uses fixed archive metadata for repeatable packaging.
