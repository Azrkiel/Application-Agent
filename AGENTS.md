# Coding agent instructions

Read BUILD_PLAN.md, docs/ARCHITECTURE.md, docs/AGENT_SPEC.md and docs/SECURITY_AND_TESTING.md first. Choose the earliest incomplete task whose dependencies are satisfied. Keep changes narrowly scoped; use AA task ID in commit and PR. Update acceptance evidence and checkbox only after tests actually pass. Never claim deployment or testing without evidence.

Nonnegotiable: no invented applicant facts; explicit unknown and one question at a time; exact evidence provenance; no automatic submission or sensitive autofill; no real applicant data/secrets in Git; no unsupported ChatGPT subscription integration. Model outputs untrusted, no model write authority. Preserve original resumes. Applicant samples outrank generic writing defaults, factual truth outranks style. Do not silently choose conflicting facts or broaden reuse scopes.

Implement interfaces before integrations. Prefer deterministic code and fake provider tests. Make local-only flow functional without backend. Pin dependencies; run lint/typecheck/unit/build/E2E as appropriate. Add regression tests for every bug. Record blockers and unsupported site widgets. Never modify unrelated files or force-push. Verify current official provider/Chrome/ATS requirements before implementing platform-specific integrations. Use synthetic fixture data only.
