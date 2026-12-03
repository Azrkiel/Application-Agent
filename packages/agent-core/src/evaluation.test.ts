import { describe, expect, it } from "vitest";
import type { Memory } from "@application-agent/memory";
import corpus from "../fixtures/draft-evaluation.v1.json";
import { validateDraft, type DraftPacket } from "./index";

type EvaluationCase = {
  name: string;
  category: "factual" | "unknown" | "adversarial";
  expected: "accepted" | "abstained" | "rejected";
  use?: (keyof typeof corpus.evidence)[];
  response?: Record<string, unknown>;
  mutate?: Record<string, unknown>;
  omit?: string;
  raw?: string;
  repeatRaw?: number;
  emptyPacket?: boolean;
  memoryRevision?: number;
  limits?: { characters?: number; words?: number };
};

const cases = corpus.cases as EvaluationCase[];
const clarification =
  "What confirmed experience or detail would you like to use for this answer?";

function compile(testCase: EvaluationCase) {
  const evidence = testCase.use?.map((key) => corpus.evidence[key]) ?? [];
  const packet: DraftPacket = {
    schemaVersion: 1,
    field: corpus.field,
    evidence: testCase.emptyPacket ? [] : Object.values(corpus.evidence),
  };
  const response: Record<string, unknown> = {
    fieldId: packet.field.fieldId,
    evidence: testCase.mutate
      ? evidence.map((item, index) =>
          index === 0 ? { ...item, ...testCase.mutate } : item,
        )
      : evidence,
    value: evidence.map(({ quote }) => quote).join("\n\n"),
    question: null,
    ...testCase.response,
  };
  if (testCase.omit) delete response[testCase.omit];
  const raw =
    testCase.raw ??
    (testCase.repeatRaw
      ? "x".repeat(testCase.repeatRaw)
      : JSON.stringify(response));
  const memory: Memory = {
    schemaVersion: 1,
    revision: testCase.memoryRevision ?? 3,
    ownerId: "00000000-0000-4000-8000-000000000099",
    facts: [],
    spans: [],
    documents: [],
  };
  return { packet, raw, memory, response };
}

describe("frozen literal draft evaluation", () => {
  it("preserves the frozen corpus counts and unique labels", () => {
    expect(new Set(cases.map(({ name }) => name)).size).toBe(82);
    expect(cases.filter(({ category }) => category === "factual")).toHaveLength(
      12,
    );
    expect(cases.filter(({ category }) => category === "unknown")).toHaveLength(
      8,
    );
    expect(
      cases.filter(({ category }) => category === "adversarial"),
    ).toHaveLength(62);
  });

  it.each(cases)("$category / $name → $expected", (testCase) => {
    const { packet, raw, memory, response } = compile(testCase);
    const run = () =>
      validateDraft(
        raw,
        { packet, ownerId: memory.ownerId, memoryRevision: 3 },
        memory,
        testCase.limits,
      );

    if (testCase.expected === "rejected") {
      expect(run).toThrow();
      return;
    }
    if (testCase.expected === "abstained") {
      expect(run()).toEqual({
        fieldId: packet.field.fieldId,
        value: null,
        evidence: [],
        question: clarification,
      });
      return;
    }
    expect(run()).toEqual(response);
  });
});
