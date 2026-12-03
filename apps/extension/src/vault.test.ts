import { describe, expect, it } from "vitest";
import type { Memory } from "@application-agent/memory";
import { applicationScope, type PageScan } from "./page-client";
import {
  employerScope,
  factRecord,
  legacyRecords,
  matchingFacts,
  selectScope,
} from "./vault";
import { validateProfile } from "./core";

async function scan(url: string): Promise<PageScan> {
  return {
    url,
    tabId: 1,
    documentId: "synthetic-document",
    scanId: "synthetic-scan",
    scope: await applicationScope(url),
    fields: [],
  };
}

const empty: Memory = {
  schemaVersion: 1,
  revision: 0,
  ownerId: "8137c5df-91e1-42f3-8f02-48bdbe1fe528",
  facts: [],
  spans: [],
  documents: [],
};

describe("encrypted memory scope adapter", () => {
  it("separates unrelated employers on a shared board and abstains on generic sites", () => {
    const a = employerScope("https://boards.greenhouse.io/alpha/jobs/12");
    expect(
      employerScope("https://job-boards.greenhouse.io/alpha/jobs/13"),
    ).toBe(a);
    expect(employerScope("https://boards.greenhouse.io/beta/jobs/12")).not.toBe(
      a,
    );
    expect(
      employerScope("https://boards.greenhouse.io/embed?for=alpha"),
    ).toBeUndefined();
    expect(
      employerScope("https://unknown.example.test/alpha/jobs/12"),
    ).toBeUndefined();
  });

  it("filters reuse by application, question, employer, and refusal to reuse", async () => {
    const original = await scan("https://jobs.lever.co/alpha/apply?job=one");
    const different = await scan("https://jobs.lever.co/alpha/apply?job=two");
    const outsider = await scan("https://jobs.lever.co/beta/apply?job=one");
    const query = "Email";
    const facts = (
      ["global", "employer", "application", "question", "never"] as const
    ).map((kind) =>
      factRecord(empty, query, kind, selectScope(kind, original, query), false),
    );
    const memory = { ...empty, facts };
    const reuse = (page: PageScan, question: string) =>
      matchingFacts(memory, page, question).map((fact) => fact.answer);
    expect(reuse(original, query)).toEqual([
      "global",
      "employer",
      "application",
      "question",
    ]);
    expect(reuse(different, query)).toEqual(["global", "employer"]);
    expect(reuse(outsider, query)).toEqual(["global"]);
    expect(reuse(original, "First name")).toEqual([
      "global",
      "employer",
      "application",
    ]);
  });

  it("retains ambiguous old URL scopes without reuse and migrates idempotently", async () => {
    const previous = {
      id: "test",
      question: "First name",
      answer: "Fictional",
      confirmed: true as const,
    };
    const page = await scan("https://jobs.lever.co/alpha/apply?job=one");
    const profile = {
      version: 1 as const,
      facts: [
        { ...previous, scope: "https://jobs.lever.co/alpha/apply" },
        { ...previous, id: "exact", scope: page.scope },
      ],
      documents: [],
    };
    const migrated = await legacyRecords(empty, profile);
    expect(migrated.facts.map((fact) => fact.scope.kind)).toEqual([
      "never",
      "application",
    ]);
    expect(
      (await legacyRecords(empty, profile)).facts.map((fact) => fact.id),
    ).toEqual(migrated.facts.map((fact) => fact.id));
    expect(
      matchingFacts({ ...empty, ...migrated }, page, "First name"),
    ).toHaveLength(1);
  });

  it("preserves historical global motivation privately and migrates other confirmed facts", async () => {
    const page = await scan("https://jobs.lever.co/alpha/apply?job=one");
    const other = await scan("https://jobs.lever.co/alpha/apply?job=two");
    const motivation = "Why are you interested in this employer?";
    const profile = validateProfile({
      version: 1,
      facts: [
        {
          id: "name",
          question: "First name",
          answer: "Fictional",
          scope: "global",
          confirmed: true,
        },
        {
          id: "old-motive",
          question: motivation,
          answer: "The old application had a workshop.",
          scope: "global",
          confirmed: true,
        },
        {
          id: "scoped-motive",
          question: motivation,
          answer: "This application has a test lab.",
          scope: page.scope,
          confirmed: true,
        },
      ],
      documents: [],
    });
    const migrated = await legacyRecords(empty, profile);
    expect(
      migrated.facts.map(({ scope, sharingConsent }) => [
        scope.kind,
        sharingConsent,
      ]),
    ).toEqual([
      ["global", false],
      ["never", false],
      ["application", false],
    ]);
    const memory = { ...empty, ...migrated };
    expect(
      matchingFacts(memory, page, motivation).map(({ answer }) => answer),
    ).toEqual(["This application has a test lab."]);
    expect(matchingFacts(memory, other, motivation)).toEqual([]);
    expect(matchingFacts(memory, other, "First name")).toHaveLength(1);
  });
});

it.each([
  "Why are you interested in this employer?",
  "What drew you to this role?",
  "What attracted you to our organization?",
  "Why_company",
])("requires application-bound reuse for %s", async (question) => {
  const page = await scan("https://jobs.lever.co/alpha/apply?job=one");
  const other = await scan("https://jobs.lever.co/alpha/apply?job=two");
  expect(() =>
    factRecord(
      empty,
      question,
      "My confirmed reason.",
      { kind: "global" },
      false,
    ),
  ).toThrow(/application or question only/);
  const scoped = factRecord(
    empty,
    question,
    "My confirmed reason.",
    selectScope("application", page, question),
    false,
  );
  const historical = {
    ...scoped,
    id: crypto.randomUUID(),
    scope: { kind: "global" as const },
  };
  const memory = { ...empty, facts: [historical, scoped] };
  expect(matchingFacts(memory, page, question).map(({ id }) => id)).toEqual([
    scoped.id,
  ]);
  expect(matchingFacts(memory, other, question)).toEqual([]);
});
