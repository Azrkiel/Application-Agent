import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recordSchemas } from "./index";

const fixtures = JSON.parse(
  readFileSync(new URL("../fixtures/v1/records.json", import.meta.url), "utf8"),
) as Record<keyof typeof recordSchemas, Record<string, unknown>>;

describe("v1 shared records", () => {
  for (const name of Object.keys(
    recordSchemas,
  ) as (keyof typeof recordSchemas)[]) {
    const schema = recordSchemas[name];
    const payload = fixtures[name];

    it(`round-trips a ${name} record through JSON`, () => {
      const parsed = schema.parse(payload);
      expect(schema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(payload);
    });

    it(`rejects missing and invalid versions on ${name}`, () => {
      const missingVersion = { ...payload };
      delete missingVersion.schemaVersion;
      for (const invalid of [
        missingVersion,
        { ...payload, schemaVersion: 0 },
        { ...payload, schemaVersion: 2 },
        { ...payload, schemaVersion: "1" },
        { ...payload, schemaVersion: true },
      ]) {
        expect(schema.safeParse(invalid).success).toBe(false);
      }
    });

    it(`rejects unexpected keys and untyped metadata on ${name}`, () => {
      for (const invalid of [
        { ...payload, extra: true },
        { ...payload, id: "not-a-uuid" },
        { ...payload, updatedAt: "2025-02-30T13:14:15.000Z" },
        { ...payload, updatedAt: "0000-01-01T13:14:15.000Z" },
        { ...payload, revision: "1" },
        { ...payload, revision: 0 },
      ]) {
        expect(schema.safeParse(invalid).success).toBe(false);
      }
    });
  }

  it("keeps scoped reuse explicit and enforces date precision", () => {
    const fact = fixtures.fact;
    const date = (precision: string, value: string) => ({
      kind: "date",
      value: { precision, date: value },
    });

    expect(
      recordSchemas.fact.safeParse({
        ...fact,
        scope: { kind: "employer", id: "example" },
      }).success,
    ).toBe(true);
    expect(
      recordSchemas.fact.safeParse({
        ...fact,
        scope: { kind: "global", id: "example" },
      }).success,
    ).toBe(false);
    expect(
      recordSchemas.fact.safeParse({ ...fact, value: date("month", "2024-02") })
        .success,
    ).toBe(true);
    expect(
      recordSchemas.fact.safeParse({
        ...fact,
        value: date("month", "2024-02-29"),
      }).success,
    ).toBe(false);
    expect(
      recordSchemas.fact.safeParse({
        ...fact,
        value: date("day", "2025-02-29"),
      }).success,
    ).toBe(false);
    expect(
      recordSchemas.fact.safeParse({ ...fact, confirmationId: undefined })
        .success,
    ).toBe(false);
  });

  it("requires source span offsets to form a nonempty range", () => {
    const span = fixtures.sourceSpan;
    for (const [start, end] of [
      [10, 1],
      [1, 1],
    ]) {
      expect(
        recordSchemas.sourceSpan.safeParse({ ...span, start, end }).success,
      ).toBe(false);
    }
  });

  it("requires evidence for a fillable proposal and null for blocked states", () => {
    const proposal = fixtures.proposal;

    for (const status of ["verified", "draft"]) {
      expect(
        recordSchemas.proposal.safeParse({ ...proposal, status }).success,
      ).toBe(true);
      expect(
        recordSchemas.proposal.safeParse({
          ...proposal,
          status,
          claimEvidence: [],
        }).success,
      ).toBe(false);
    }
    for (const status of ["unknown", "manual", "conflict", "existing"]) {
      expect(
        recordSchemas.proposal.safeParse({ ...proposal, status }).success,
      ).toBe(false);
      expect(
        recordSchemas.proposal.safeParse({
          ...proposal,
          status,
          value: null,
          claimEvidence: [],
        }).success,
      ).toBe(true);
    }
  });

  it("rejects URL tokens, raw field values and raw provider errors", () => {
    expect(
      recordSchemas.applicationSession.safeParse({
        ...fixtures.applicationSession,
        origin: "https://jobs.example.test?token=synthetic",
      }).success,
    ).toBe(false);
    expect(
      recordSchemas.field.safeParse({
        ...fixtures.field,
        existingValue: "synthetic",
      }).success,
    ).toBe(false);
    expect(
      recordSchemas.providerJob.safeParse({
        ...fixtures.providerJob,
        errorMessage: "synthetic",
      }).success,
    ).toBe(false);
  });
});
