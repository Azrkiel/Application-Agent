# Application Agent

A local-first, evidence-grounded Chrome extension for job and internship applications. Import a résumé, essays, and personal notes; confirm facts; detect application fields; draft and review answers; retain confirmed information for future applications.

**Product rule:** If the applicant has not supplied evidence, say "I do not know" and ask one specific question. Never invent achievements, metrics, experience, motives, dates, eligibility, or qualifications.

## Start here

- [BUILD_PLAN.md](BUILD_PLAN.md): ordered implementation backlog and acceptance criteria.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): component boundaries, database design, agent and browser contracts.
- [docs/AGENT_SPEC.md](docs/AGENT_SPEC.md): evidence, clarification, writing, tailoring and interview workflows.
- [docs/SECURITY_AND_TESTING.md](docs/SECURITY_AND_TESTING.md): threat model, release gates, evaluation and testing.
- [AGENTS.md](AGENTS.md): instructions for coding agents working on this repository.

## Status

Initial engineering plan and prototype migration. Production features are planned, not completed. See the build plan for the source of truth on milestones.

## Integration

ChatGPT subscription mode is a user-controlled prompt handoff, not an API or direct memory integration. Automated model requests require separately authorized API access and billing. The application maintains its own user-controlled knowledge base.

## Privacy

This repository is public. Never commit real applicant résumés, essays, profile exports, transcripts, API keys, cookies, or production records. Only synthetic fixtures belong in Git. Applicants retain control of all writes, reuse decisions and final submission.

