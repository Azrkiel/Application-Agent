import { describe, expect, it } from "vitest";
import type { Fact } from "@application-agent/contracts";
import {
  createExperience,
  experienceFactKey,
  experienceSchema,
  parseExperienceValue,
  readExperienceField,
  searchExperiences,
  setExperienceField,
} from "./experience";

const ownerId = "00000000-0000-4000-8000-000000000001";
const now = new Date("2026-12-03T00:00:00.000Z");
const record = createExperience(
  ownerId,
  "00000000-0000-4000-8000-000000000002",
  "employment",
  now,
);
const organization: Fact = {
  schemaVersion: 1,
  id: "00000000-0000-4000-8000-000000000003",
  ownerId,
  canonicalKey: "employer",
  revision: 1,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  state: "confirmed",
  scope: { kind: "global" },
  sensitivity: "ordinary",
  value: { kind: "text", value: "Synthetic Materials Lab" },
  confirmationId: "00000000-0000-4000-8000-000000000004",
  sourceSpanIds: ["00000000-0000-4000-8000-000000000005"],
  sharingConsent: false,
};
const library = { kind: "library" } as const;

describe("typed experience records", () => {
  it("persists versioned references, leaves omitted details unknown, and returns the exact confirmed provenance", () => {
    const updated = setExperienceField(
      record,
      "organization",
      organization,
      now,
    );
    expect(updated.fields).toEqual({
      organization: { factId: organization.id, factRevision: 1 },
    });
    expect(updated.revision).toBe(2);
    expect(record.fields).toEqual({});
    expect(experienceSchema.parse(JSON.parse(JSON.stringify(updated)))).toEqual(
      updated,
    );
    expect(
      readExperienceField(
        updated,
        "organization",
        [organization],
        now,
        library,
      ),
    ).toEqual({
      status: "known",
      fact: organization,
      value: organization.value,
    });
    expect(
      readExperienceField(updated, "title", [organization], now, library),
    ).toEqual({ status: "unknown" });
    expect(
      experienceSchema.safeParse({ ...updated, organization: "unconfirmed" })
        .success,
    ).toBe(false);
    expect(
      experienceSchema.safeParse({ ...updated, schemaVersion: 2 }).success,
    ).toBe(false);
  });

  it("preserves day, month, and year precision and rejects impossible or guessed dates", () => {
    expect(parseExperienceValue("startDate", "2022")).toEqual({
      kind: "date",
      value: { date: "2022", precision: "year" },
    });
    expect(parseExperienceValue("startDate", "2022-11")).toEqual({
      kind: "date",
      value: { date: "2022-11", precision: "month" },
    });
    expect(parseExperienceValue("endDate", "2024-02-29")).toEqual({
      kind: "date",
      value: { date: "2024-02-29", precision: "day" },
    });
    for (const date of ["February 2024", "2025-02-29", "2024-13", "0000"]) {
      expect(() => parseExperienceValue("endDate", date)).toThrow(
        /confirmed date/,
      );
    }
    expect(() =>
      setExperienceField(record, "startDate", organization, now),
    ).toThrow(/correct type/);
    const imported = {
      ...organization,
      value: { kind: "text" as const, value: "2022-11" },
    };
    const linked = setExperienceField(record, "startDate", imported, now);
    expect(
      readExperienceField(linked, "startDate", [imported], now, library),
    ).toEqual({
      status: "known",
      fact: imported,
      value: { kind: "date", value: { date: "2022-11", precision: "month" } },
    });
  });

  it("requires current confirmed same-owner evidence and expires a stale revision on correction", () => {
    const updated = setExperienceField(
      record,
      "organization",
      organization,
      now,
    );
    const foreign = { ...organization, ownerId: crypto.randomUUID() };
    const expired = { ...organization, validUntil: now.toISOString() };
    const unconfirmed = { ...organization, state: "candidate" as const };
    const sensitive = { ...organization, sensitivity: "sensitive" as const };
    const sibling = { ...organization, entityId: crypto.randomUUID() };
    for (const invalid of [foreign, expired, unconfirmed, sensitive, sibling]) {
      expect(() =>
        setExperienceField(record, "organization", invalid, now),
      ).toThrow(/current confirmed fact/);
    }
    expect(
      readExperienceField(
        updated,
        "organization",
        [{ ...organization, revision: 2 }],
        now,
        library,
      ),
    ).toEqual({ status: "stale" });
    const cleared = setExperienceField(updated, "organization", null, now);
    expect(
      readExperienceField(
        cleared,
        "organization",
        [organization],
        now,
        library,
      ),
    ).toEqual({ status: "unknown" });
  });

  it("filters exact reuse scope before returning an experience value", () => {
    const privateFact = { ...organization, scope: { kind: "never" as const } };
    const privateRecord = setExperienceField(
      record,
      "organization",
      privateFact,
      now,
    );
    expect(
      readExperienceField(
        privateRecord,
        "organization",
        [privateFact],
        now,
        library,
      ).status,
    ).toBe("known");
    expect(
      readExperienceField(privateRecord, "organization", [privateFact], now, {
        kind: "reuse",
      }),
    ).toEqual({ status: "unknown" });

    const jobId = crypto.randomUUID();
    const scoped = {
      ...organization,
      scope: { kind: "application" as const, id: jobId },
    };
    const scopedRecord = setExperienceField(
      record,
      "organization",
      scoped,
      now,
    );
    expect(
      readExperienceField(scopedRecord, "organization", [scoped], now, {
        kind: "reuse",
        application: jobId,
      }).status,
    ).toBe("known");
    expect(
      readExperienceField(scopedRecord, "organization", [scoped], now, {
        kind: "reuse",
        application: crypto.randomUUID(),
      }),
    ).toEqual({ status: "unknown" });
  });

  it("reports contradictions among eligible facts and preserves deleted-record privacy", () => {
    const fact = {
      ...organization,
      canonicalKey: experienceFactKey("organization"),
      entityId: record.id,
    };
    const updated = setExperienceField(record, "organization", fact, now);
    const conflict = {
      ...fact,
      id: crypto.randomUUID(),
      value: { kind: "text" as const, value: "Another synthetic lab" },
    };
    expect(
      readExperienceField(updated, "organization", [fact, conflict], now, {
        kind: "reuse",
      }),
    ).toEqual({ status: "conflict" });
    const unrelated = { ...conflict, entityId: crypto.randomUUID() };
    expect(
      readExperienceField(updated, "organization", [fact, unrelated], now, {
        kind: "reuse",
      }).status,
    ).toBe("known");
    expect(
      readExperienceField(
        { ...updated, deletedAt: now.toISOString() },
        "organization",
        [fact],
        now,
        library,
      ),
    ).toEqual({ status: "unknown" });
  });
});

it("searches only current typed experience evidence visible to the requesting owner and application", () => {
  const application = crypto.randomUUID();
  const scoped = {
    ...organization,
    scope: { kind: "application" as const, id: application },
  };
  const linked = setExperienceField(record, "organization", scoped, now);
  const otherOwner = crypto.randomUUID();
  const foreign = setExperienceField(
    { ...record, ownerId: otherOwner, id: crypto.randomUUID() },
    "organization",
    { ...scoped, id: crypto.randomUUID(), ownerId: otherOwner },
    now,
  );
  const search = (facts: Fact[], context: string, query = "materials lab") =>
    searchExperiences(
      ownerId,
      [linked, foreign],
      facts,
      now,
      { kind: "reuse", application: context },
      { kind: "employment", text: query },
    );

  expect(search([scoped], application)).toEqual([
    expect.objectContaining({
      id: linked.id,
      details: expect.arrayContaining([
        {
          field: "organization",
          result: { status: "known", fact: scoped, value: scoped.value },
        },
      ]),
    }),
  ]);
  expect(search([scoped], crypto.randomUUID())).toEqual([]);
  expect(search([{ ...scoped, ownerId: otherOwner }], application)).toEqual([]);
  expect(search([{ ...scoped, revision: 2 }], application)).toEqual([]);
  expect(
    search([{ ...scoped, validUntil: now.toISOString() }], application),
  ).toEqual([]);
  const opposing: Fact = {
    ...scoped,
    id: crypto.randomUUID(),
    value: { kind: "text", value: "Different confirmed employer" },
  };
  expect(search([scoped, opposing], application)).toEqual([]);
  expect(search([scoped], application, "project-only detail")).toEqual([]);
});
