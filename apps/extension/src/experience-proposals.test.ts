import {
  createExperience,
  experienceFactKey,
  setExperienceField,
} from "@application-agent/applicant";
import type {
  Fact,
  SourceDocument,
  SourceSpan,
} from "@application-agent/contracts";
import type { Memory } from "@application-agent/memory";
import { describe, expect, it } from "vitest";
import { resolve, type Field } from "./core";
import {
  isEmploymentExperienceField,
  resolveExperienceProposal,
} from "./experience-proposals";
import type { PageScan } from "./page-client";
import { lookup, matchingFacts } from "./vault";

const now = new Date("2026-12-03T12:00:00.000Z");
const timestamp = now.toISOString();
const ownerId = crypto.randomUUID();
const cases = [
  {
    detail: "title",
    label: "Employment job title",
    canonicalKey: "job title",
    answer: "Grid Systems Analyst",
    vagueLabel: "Job title",
  },
  {
    detail: "organization",
    label: "Employment organization",
    canonicalKey: "prior employer",
    answer: "Grid Research Cooperative",
    vagueLabel: "Organization",
  },
] as const;

describe.each(cases)("typed employment $detail proposals", (testCase) => {
  const { detail, label, canonicalKey, answer, vagueLabel } = testCase;
  const field: Field = {
    id: `employment-${detail}`,
    label,
    type: "text",
    existingValuePresent: false,
    sensitive: false,
    required: false,
    maxLength: null,
    options: [],
  };
  const page: PageScan = {
    tabId: 1,
    documentId: "document",
    scanId: "scan",
    scope: `application:v1:${"1".repeat(64)}`,
    url: "https://jobs.lever.co/synthetic-board/sample-job/apply",
    fields: [field],
  };
  const application = lookup(page, field.label).application!;
  const record = createExperience(
    ownerId,
    crypto.randomUUID(),
    "employment",
    now,
  );
  const source: SourceDocument = {
    id: crypto.randomUUID(),
    ownerId,
    schemaVersion: 1,
    revision: 3,
    kind: "resume",
    title: "Synthetic resume",
    text: `${answer}\n2023-2024`,
    contentHash: "a".repeat(64),
    parserVersion: "test",
    rawRef: "fixture",
    importedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
    sharingConsent: false,
  };
  const span: SourceSpan = {
    id: crypto.randomUUID(),
    ownerId,
    schemaVersion: 1,
    revision: 4,
    sourceId: source.id,
    sourceRevision: source.revision,
    start: 0,
    end: answer.length,
    quote: answer,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const fact: Extract<Fact, { state: "confirmed" }> = {
    id: crypto.randomUUID(),
    ownerId,
    schemaVersion: 1,
    revision: 2,
    createdAt: timestamp,
    updatedAt: timestamp,
    canonicalKey,
    state: "confirmed",
    value: { kind: "text", value: answer },
    scope: { kind: "application", id: application },
    sensitivity: "ordinary",
    confirmationId: crypto.randomUUID(),
    sourceSpanIds: [span.id],
    sharingConsent: false,
  };
  const linkedRecord = setExperienceField(record, detail, fact, now);
  const memory: Memory = {
    schemaVersion: 1,
    ownerId,
    revision: 3,
    facts: [fact],
    documents: [source],
    spans: [span],
    experiences: [linkedRecord],
  };

  function propose(
    patch: Partial<Memory> = {},
    fieldPatch: Partial<Field> = {},
  ) {
    return resolveExperienceProposal(
      { ...field, ...fieldPatch },
      { ...memory, ...patch },
      page,
      now,
    );
  }

  function withFact(next: typeof fact) {
    return {
      facts: [next],
      experiences: [setExperienceField(record, detail, next, now)],
    };
  }

  it("returns the exact detail and its confirmed fact ID for normal review", () => {
    expect(propose()).toMatchObject({
      kind: "resolved",
      proposal: {
        id: field.id,
        status: "verified",
        value: answer,
        evidence: [fact.id],
      },
      evidenceKey: expect.any(String),
      sources: [{ id: span.id, title: source.title, quote: answer }],
    });
  });

  it("requires relinking after correction and binds the new evidence even when its text stays the same", () => {
    const revision = { ...fact, revision: fact.revision + 1 };
    expect(propose({ facts: [revision] })).toMatchObject({ kind: "abstain" });
    const relinked = propose(withFact(revision));
    expect(relinked.kind).toBe("resolved");
    expect(relinked).not.toEqual(propose());
    const changedSource = { ...source, revision: source.revision + 1 };
    expect(propose({ documents: [changedSource] })).toMatchObject({
      kind: "abstain",
    });
    const changedSpan = {
      ...span,
      revision: span.revision + 1,
      sourceRevision: changedSource.revision,
    };
    expect(
      propose({ documents: [changedSource], spans: [changedSpan] }),
    ).not.toEqual(propose());
  });

  it("does not use unrelated, unverifiable, deleted or essay evidence", () => {
    const unrelated = {
      ...span,
      start: answer.length + 1,
      end: source.text.length,
      quote: "2023-2024",
    };
    const longerQuote = `Synthetic ${answer}`;
    const longerDetail = { ...source, text: `${longerQuote}\n2023-2024` };
    const unsupported = {
      ...span,
      end: longerQuote.length,
      quote: longerQuote,
    };
    for (const patch of [
      { spans: [] },
      { spans: [unrelated] },
      { documents: [longerDetail], spans: [unsupported] },
      { documents: [{ ...source, kind: "essay" as const }] },
      { documents: [{ ...source, deletedAt: timestamp }] },
      { spans: [{ ...span, ownerId: crypto.randomUUID() }] },
    ]) {
      expect(propose(patch)).toMatchObject({
        kind: "abstain",
        proposal: { value: "", evidence: [] },
      });
    }
  });

  it("preserves exact confirmed answers when there is no current typed link", () => {
    const direct: typeof fact = {
      ...fact,
      id: crypto.randomUUID(),
      canonicalKey: field.label,
      sourceSpanIds: [],
    };
    for (const experiences of [
      [],
      [record],
      [{ ...linkedRecord, deletedAt: timestamp }],
    ]) {
      const directMemory = { ...memory, facts: [direct], experiences };
      expect(resolveExperienceProposal(field, directMemory, page, now)).toEqual(
        {
          kind: "no-match",
        },
      );
      expect(
        resolve(field, matchingFacts(directMemory, page, field.label), ""),
      ).toMatchObject({
        status: "verified",
        value: answer,
        evidence: [direct.id],
      });
    }
    expect(
      propose({ facts: [direct, { ...fact, revision: fact.revision + 1 }] }),
    ).toMatchObject({
      kind: "abstain",
      proposal: { status: "unknown", value: "", evidence: [] },
    });
  });

  it("accepts a directly confirmed typed detail without inventing a document citation", () => {
    const direct = {
      ...fact,
      canonicalKey: experienceFactKey(detail),
      entityId: record.id,
      sourceSpanIds: [],
    };
    expect(propose(withFact(direct))).toMatchObject({
      kind: "resolved",
      proposal: { value: answer, evidence: [fact.id] },
      sources: [],
    });
  });

  it("withholds other-owner, other-application, expired, private, and scoped-unreadable details", () => {
    expect(
      resolveExperienceProposal(
        field,
        memory,
        { ...page, scope: `application:v1:${"2".repeat(64)}` },
        now,
      ),
    ).toMatchObject({ kind: "abstain" });
    expect(resolveExperienceProposal(field, memory, null, now)).toMatchObject({
      kind: "abstain",
    });
    const foreignOwner = crypto.randomUUID();
    for (const patch of [
      { facts: [{ ...fact, ownerId: foreignOwner }] },
      { facts: [{ ...fact, validUntil: timestamp }] },
      { facts: [{ ...fact, sensitivity: "sensitive" as const }] },
      { facts: [{ ...fact, scope: { kind: "never" as const } }] },
    ]) {
      expect(propose(patch)).toMatchObject({
        kind: "abstain",
        proposal: { value: "", evidence: [] },
      });
    }
    expect(
      propose({ experiences: [{ ...linkedRecord, ownerId: foreignOwner }] }),
    ).toEqual({ kind: "no-match" });
  });

  it("does not use out-of-application disagreements to block the current scoped record", () => {
    const outside: typeof fact = {
      ...fact,
      id: crypto.randomUUID(),
      scope: { kind: "application", id: crypto.randomUUID() },
      value: { kind: "text", value: "Outside detail" },
      sourceSpanIds: [],
    };
    expect(propose({ facts: [fact, outside] })).toEqual(propose());
  });

  it("abstains from eligible contradictions and multiple matching experiences", () => {
    const opposite: typeof fact = {
      ...fact,
      id: crypto.randomUUID(),
      value: { kind: "text", value: "Another detail" },
      sourceSpanIds: [],
    };
    expect(propose({ facts: [fact, opposite] })).toMatchObject({
      kind: "abstain",
    });
    expect(
      propose({
        facts: [fact, { ...opposite, canonicalKey: field.label }],
      }),
    ).toMatchObject({ kind: "abstain" });
    const anotherRecord = { ...linkedRecord, id: crypto.randomUUID() };
    expect(
      propose({ experiences: [linkedRecord, anotherRecord] }),
    ).toMatchObject({ kind: "abstain" });
  });

  it("preserves manual and prefilled fields and ignores ambiguous labels", () => {
    expect(isEmploymentExperienceField(field)).toBe(true);
    expect(isEmploymentExperienceField({ ...field, label: vagueLabel })).toBe(
      false,
    );
    expect(propose({}, { sensitive: true })).toMatchObject({
      kind: "abstain",
      proposal: { status: "manual" },
    });
    expect(propose({}, { existingValuePresent: true })).toMatchObject({
      kind: "abstain",
      proposal: { status: "existing" },
    });
    expect(propose({}, { label: vagueLabel })).toEqual({ kind: "no-match" });
    expect(propose({}, { label: label + " and work authorization" })).toEqual({
      kind: "no-match",
    });
  });

  it("respects exact option and character constraints and withholds incompatible controls", () => {
    expect(propose({}, { maxLength: answer.length - 1 })).toMatchObject({
      kind: "abstain",
    });
    expect(propose({}, { type: "number" })).toMatchObject({ kind: "abstain" });
    expect(
      propose({}, { type: "textarea", maxLength: answer.length }),
    ).toMatchObject({
      kind: "resolved",
      proposal: { value: answer },
    });
    const correct = { label: answer, value: "grid-analysis" };
    const lowercase = { label: answer.toLowerCase(), value: "wrong" };
    expect(
      propose({}, { type: "select-one", options: [lowercase] }),
    ).toMatchObject({ kind: "abstain" });
    expect(
      propose(
        {},
        {
          type: "select-one",
          options: [correct, { ...correct, value: "other" }],
        },
      ),
    ).toMatchObject({ kind: "abstain" });
    expect(
      propose({}, { type: "select-one", options: [correct, lowercase] }),
    ).toMatchObject({ kind: "resolved", proposal: { value: correct.value } });
  });
});
