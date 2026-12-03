import { expect, it } from "vitest";
import { eligibleFacts, type Memory } from "@application-agent/memory";
import { reviseFactScope } from "./fact-reuse";
import { factRecord } from "./vault";

it("revises only reuse metadata and invalidates old fact references", () => {
  const memory: Memory = {
    ownerId: crypto.randomUUID(),
    revision: 1,
    schemaVersion: 1,
    facts: [],
    documents: [],
    spans: [],
  };
  const fact = {
    ...factRecord(
      memory,
      "Project reference",
      "Steel coupons",
      { kind: "global" },
      true,
    ),
    sourceSpanIds: [crypto.randomUUID()],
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
