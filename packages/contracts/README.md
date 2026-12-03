# Shared record contracts

`@application-agent/contracts` exports the version 1 Zod record schemas and their inferred TypeScript types. The checked-in Draft 2020-12 schemas under `schemas/v1/` provide the shared JSON shape for the FastAPI service. Both runtimes use the synthetic records under `fixtures/v1/` for roundtrip tests.

From the workspace root, run `pnpm --filter @application-agent/contracts schema:generate` after editing a contract and `pnpm --filter @application-agent/contracts schema:check` to check that the artifacts are current.

Source spans use an inclusive start and exclusive end. Both runtime validators enforce `end > start`. Verifying the quote against the original source requires the referenced document and its revision. Approval records reference a specific proposal, field fingerprint and session. Consumers must resolve those references and check the current revisions before applying an approval.
