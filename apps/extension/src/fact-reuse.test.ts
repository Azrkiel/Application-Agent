import { expect, it } from "vitest";
import { eligibleFacts, type Memory } from "@application-agent/memory";
import { reviseFactScope } from "./fact-reuse";
import { factRecord, sourceRecord } from "./vault";

it("revises only reuse metadata and invalidates old fact references", async () => {
  const memory: Memory = {
    ownerId: crypto.randomUUID(),
    revision: 1,
    schemaVersion: 1,
    facts: [],
    documents: [],
    spans: [],
  };
  const source = await sourceRecord(
    memory,
    "resume",
    "Synthetic résumé",
    "Steel coupons",
  );
  const spanId = crypto.randomUUID();
  memory.documents.push(source);
  memory.spans.push({
    id: spanId,
    ownerId: memory.ownerId,
    schemaVersion: 1,
    revision: 1,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    sourceId: source.id,
    sourceRevision: source.revision,
    quote: source.text,
    start: 0,
    end: source.text.length,
  });
  const fact = {
    ...factRecord(
      memory,
      "Project reference",
      "Steel coupons",
      { kind: "global" },
      true,
    ),
    sourceSpanIds: [spanId],
  };
  const application = crypto.randomUUID();
  memory.facts.push(fact);

  reviseFactScope(memory, fact, { kind: "application", id: application });
  expect(eligibleFacts(memory, {})).toEqual([]);
  expect(eligibleFacts(memory, { application: crypto.randomUUID() })).toEqual(
    [],
  );
  const [scoped] = eligibleFacts(memory, { application });
  expect(scoped).toMatchObject({
    id: fact.id,
    value: fact.value,
    revision: fact.revision + 1,
    sourceSpanIds: fact.sourceSpanIds,
    sharingConsent: true,
  });

  expect(() => reviseFactScope(memory, fact, { kind: "global" })).toThrow(
    /changed/,
  );
  expect(() =>
    reviseFactScope(
      memory,
      { ...scoped, ownerId: crypto.randomUUID() },
      { kind: "global" },
    ),
  ).toThrow(/changed/);
  reviseFactScope(memory, scoped, { kind: "never" });
  expect(memory.facts[0].sharingConsent).toBe(false);
  expect(eligibleFacts(memory, { application })).toEqual([]);
});
