import { expect, it } from "vitest";
import type { Fact } from "@application-agent/contracts";
import type { Memory } from "@application-agent/memory";
import { offlineProvider, prepareDraft, validateDraft } from "./index";

const ownerId = crypto.randomUUID();
const now = new Date().toISOString();
const field = { fieldId: "f1", label: "Describe your CAD experience." };
const confirmed: Fact = {
  ownerId,
  id: crypto.randomUUID(),
  revision: 1,
  schemaVersion: 1,
  createdAt: now,
  updatedAt: now,
  state: "confirmed",
  confirmationId: crypto.randomUUID(),
  canonicalKey: "cad experience",
  value: { kind: "text", value: "I modeled a bracket in CAD." },
  scope: { kind: "global" },
  sensitivity: "ordinary",
  sourceSpanIds: [],
  sharingConsent: true,
};
const memory: Memory = {
  schemaVersion: 1,
  ownerId,
  revision: 1,
  facts: [confirmed],
  documents: [],
  spans: [],
};
const rules = {
  assistanceAllowed: true,
  sharing: "outbound",
  canonicalKey: "describe your cad experience",
} as const;

it("accepts an exact literal evidence draft and rejects an embellished claim with the same citation", async () => {
  const draft = prepareDraft(memory, {}, field, rules);
  const text = await offlineProvider.generate(
    draft.packet,
    new AbortController().signal,
  );
  expect(validateDraft(text, draft, memory).value).toBe(
    "I modeled a bracket in CAD.",
  );
  expect(() =>
    validateDraft(text, draft, { ...memory, ownerId: crypto.randomUUID() }),
  ).toThrow(/changed/);
  const forged = { ...JSON.parse(text), value: "I led a CAD team of 20." };
  expect(() => validateDraft(JSON.stringify(forged), draft, memory)).toThrow(
    /unsupported text/,
  );
  expect(() => validateDraft(text, draft, { ...memory, revision: 2 })).toThrow(
    /changed/,
  );
  expect(() => validateDraft(text, draft, memory, { words: 3 })).toThrow(
    /exceeds/,
  );
});

it("filters scope, sharing and conflicting facts before drafting", () => {
  const local = {
    ...confirmed,
    id: crypto.randomUUID(),
    scope: { kind: "application", id: crypto.randomUUID() },
  } as Fact;
  const conflict = {
    ...confirmed,
    id: crypto.randomUUID(),
    value: { kind: "text", value: "I assembled a bracket." },
    sharingConsent: false,
  } as Fact;
  expect(
    prepareDraft(
      { ...memory, facts: [local, confirmed, conflict] },
      {},
      field,
      rules,
    ).packet.evidence,
  ).toEqual([]);
});

it("abstains from motivation answers without a confirmed answer for that question", async () => {
  const draft = prepareDraft(
    memory,
    {},
    { ...field, label: "Why are you interested in this CAD role?" },
    rules,
  );
  const text = await offlineProvider.generate(
    draft.packet,
    new AbortController().signal,
  );
  expect(validateDraft(text, draft, memory)).toMatchObject({
    value: null,
    evidence: [],
  });
});

it("keeps a confirmed motive scoped to this exact application and prompt", () => {
  const label = "Why are you interested in this role?";
  const canonicalKey = "why are you interested in this role";
  const application = crypto.randomUUID();
  const legacyGlobal = { ...confirmed, canonicalKey };
  const scoped: Fact = {
    ...legacyGlobal,
    id: crypto.randomUUID(),
    scope: { kind: "application", id: application },
    value: {
      kind: "text",
      value: "I am interested in this role for its CAD work.",
    },
  };
  const facts = [legacyGlobal, scoped];
  const getEvidence = (scope: string, prompt = label) =>
    prepareDraft(
      { ...memory, facts },
      { application: scope },
      { ...field, label: prompt },
      { ...rules, canonicalKey },
    ).packet.evidence;
  expect(getEvidence(application)).toEqual([
    expect.objectContaining({
      factId: scoped.id,
      quote: "I am interested in this role for its CAD work.",
    }),
  ]);
  expect(getEvidence(crypto.randomUUID())).toEqual([]);
  expect(
    getEvidence(application, "Describe your experience with CAD work."),
  ).toEqual([]);
});

it("requires current literal résumé evidence and both sharing permissions before ranking", () => {
  const source = {
    id: crypto.randomUUID(),
    ownerId,
    schemaVersion: 1 as const,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    kind: "resume" as const,
    title: "Synthetic résumé",
    text: "I modeled a bracket in CAD.",
    contentHash: "a".repeat(64),
    parserVersion: "test",
    rawRef: "fixture",
    importedAt: now,
    sharingConsent: true,
  };
  const span = {
    id: crypto.randomUUID(),
    ownerId,
    schemaVersion: 1 as const,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    sourceId: source.id,
    sourceRevision: 1,
    start: 0,
    end: source.text.length,
    quote: source.text,
  };
  const linked = { ...confirmed, sourceSpanIds: [span.id] };
  const snapshot = {
    ...memory,
    documents: [source],
    spans: [span],
    facts: [linked],
  };
  const evidence = (
    input: Memory,
    sharing: "local" | "outbound" = "outbound",
  ) => prepareDraft(input, {}, field, { ...rules, sharing }).packet.evidence;
  expect(evidence(snapshot)).toEqual([
    {
      factId: linked.id,
      factRevision: linked.revision,
      spanIds: [span.id],
      quote: span.quote,
    },
  ]);
  for (const invalidSource of [
    { ...source, ownerId: crypto.randomUUID() },
    { ...source, deletedAt: now },
    { ...source, revision: 2 },
    { ...source, text: "A different excerpt." },
    { ...source, kind: "essay" as const },
  ]) {
    expect(
      evidence({ ...snapshot, documents: [invalidSource] }, "local"),
    ).toEqual([]);
  }
  for (const invalidFact of [
    { ...linked, ownerId: crypto.randomUUID() },
    { ...linked, validUntil: "2000-01-01T00:00:00.000Z" },
    {
      ...linked,
      scope: { kind: "application" as const, id: crypto.randomUUID() },
    },
  ]) {
    expect(evidence({ ...snapshot, facts: [invalidFact] }, "local")).toEqual(
      [],
    );
  }
  const privateSource = {
    ...snapshot,
    documents: [{ ...source, sharingConsent: false }],
  };
  expect(evidence(privateSource)).toEqual([]);
  expect(evidence(privateSource, "local")).toHaveLength(1);
  expect(
    evidence({ ...snapshot, facts: [{ ...linked, sharingConsent: false }] }),
  ).toEqual([]);
});
