import {
  factValueSchema,
  type Fact,
  type FactValue,
} from "@application-agent/contracts";
import { z } from "zod";

export const experienceKinds = [
  "employment",
  "project",
  "education",
  "research",
  "volunteering",
  "other",
] as const;
export type ExperienceKind = (typeof experienceKinds)[number];

export const experienceFields = [
  "organization",
  "title",
  "startDate",
  "endDate",
] as const;
export type ExperienceField = (typeof experienceFields)[number];

const timestamp = z.iso.datetime({ precision: 3 }).regex(/^(?!0000)/);

export const experienceSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  ownerId: z.uuid(),
  kind: z.enum(experienceKinds),
  createdAt: timestamp,
  updatedAt: timestamp,
  revision: z.number().int().positive(),
  deletedAt: timestamp.optional(),
  fields: z.partialRecord(
    z.enum(experienceFields),
    z.strictObject({
      factId: z.uuid(),
      factRevision: z.number().int().positive(),
    }),
  ),
});
export type Experience = z.infer<typeof experienceSchema>;

export function createExperience(
  ownerId: string,
  id: string,
  kind: ExperienceKind,
  now: Date,
): Experience {
  const instant = now.toISOString();
  return experienceSchema.parse({
    schemaVersion: 1,
    ownerId,
    id,
    kind,
    createdAt: instant,
    updatedAt: instant,
    revision: 1,
    fields: {},
  });
}

export function experienceFactKey(field: ExperienceField) {
  return `experience.${field}`;
}

type ExperienceAccess =
  | { kind: "library" }
  | {
      kind: "reuse";
      employer?: string;
      application?: string;
      question?: string;
    };

function permitsAccess(fact: Fact, access: ExperienceAccess) {
  if (access.kind === "library") return true;
  const { scope } = fact;
  switch (scope.kind) {
    case "global":
      return true;
    case "never":
      return false;
    default:
      return access[scope.kind] === scope.id;
  }
}

function isDateField(field: ExperienceField) {
  return field === "startDate" || field === "endDate";
}

function exactDate(text: string) {
  const precision =
    text.length === 4 ? "year" : text.length === 7 ? "month" : "day";
  const result = factValueSchema.safeParse({
    kind: "date",
    value: { precision, date: text },
  });
  return result.success ? result.data : undefined;
}

export function parseExperienceValue(
  field: ExperienceField,
  input: string,
): FactValue {
  const text = input.trim();
  if (!text || text.length > 2000) {
    throw new Error("Enter a value of up to 2,000 characters.");
  }
  if (!isDateField(field)) return { kind: "text", value: text };
  const date = exactDate(text);
  if (!date) {
    throw new Error("Enter a confirmed date as YYYY, YYYY-MM, or YYYY-MM-DD.");
  }
  return date;
}

type ConfirmedFact = Extract<Fact, { state: "confirmed" }>;

function experienceFieldValue(field: ExperienceField, fact: Fact) {
  const { value } = fact;
  if (!isDateField(field)) return value.kind === "text" ? value : undefined;
  if (value.kind === "date") return value;
  // An imported ISO date can retain its original source reference.
  if (value.kind === "text") return exactDate(value.value);
}

export function isExperienceFieldFact(
  experience: Experience,
  field: ExperienceField,
  fact: Fact,
  now: Date,
) {
  return (
    !experience.deletedAt &&
    fact.state === "confirmed" &&
    !fact.deletedAt &&
    fact.ownerId === experience.ownerId &&
    fact.sensitivity === "ordinary" &&
    (!fact.validUntil || fact.validUntil > now.toISOString()) &&
    (!fact.entityId ||
      (fact.entityId === experience.id &&
        fact.canonicalKey === experienceFactKey(field))) &&
    Boolean(experienceFieldValue(field, fact))
  );
}

export function setExperienceField(
  experience: Experience,
  field: ExperienceField,
  fact: Fact | null,
  now: Date,
): Experience {
  if (experience.deletedAt) throw new Error("This experience was deleted.");
  const fields = { ...experience.fields };
  if (!fact) {
    delete fields[field];
  } else {
    if (!isExperienceFieldFact(experience, field, fact, now)) {
      throw new Error("Choose a current confirmed fact of the correct type.");
    }
    fields[field] = { factId: fact.id, factRevision: fact.revision };
  }
  return {
    ...experience,
    fields,
    revision: experience.revision + 1,
    updatedAt: now.toISOString(),
  };
}

type ReadResult =
  | { status: "unknown" | "stale" | "conflict" }
  | { status: "known"; fact: ConfirmedFact; value: FactValue };

export function readExperienceField(
  experience: Experience,
  field: ExperienceField,
  facts: readonly Fact[],
  now: Date,
  access: ExperienceAccess,
): ReadResult {
  const reference = experience.fields[field];
  if (!reference || experience.deletedAt) return { status: "unknown" };
  const fact = facts.find(
    (item) =>
      item.id === reference.factId && item.ownerId === experience.ownerId,
  );
  if (access.kind === "reuse" && (!fact || !permitsAccess(fact, access))) {
    return { status: "unknown" };
  }
  if (
    !fact ||
    fact.state !== "confirmed" ||
    !isExperienceFieldFact(experience, field, fact, now) ||
    fact.revision !== reference.factRevision
  ) {
    return { status: "stale" };
  }

  const value = experienceFieldValue(field, fact);
  if (!value) return { status: "stale" };
  const conflictingFact = facts.some(
    (item) =>
      item.id !== fact.id &&
      item.canonicalKey === fact.canonicalKey &&
      item.entityId === fact.entityId &&
      isExperienceFieldFact(experience, field, item, now) &&
      permitsAccess(item, access) &&
      JSON.stringify(experienceFieldValue(field, item)) !==
        JSON.stringify(value),
  );
  if (conflictingFact) return { status: "conflict" };
  return { status: "known", fact, value };
}

/** Search only the fields visible in the supplied access context. */
export function searchExperiences(
  ownerId: string,
  records: readonly Experience[],
  facts: readonly Fact[],
  now: Date,
  access: ExperienceAccess,
  query: { text?: string; kind?: ExperienceKind },
) {
  const words =
    query.text?.trim().toLowerCase().split(/\s+/u).filter(Boolean) ?? [];
  const ownerFacts = facts.filter((fact) => fact.ownerId === ownerId);
  return records.flatMap((record) => {
    if (
      record.ownerId !== ownerId ||
      record.deletedAt ||
      (query.kind && record.kind !== query.kind)
    )
      return [];
    const details = experienceFields.map((field) => ({
      field,
      result: readExperienceField(record, field, ownerFacts, now, access),
    }));
    const visible = details.flatMap(({ result }) => {
      if (result.status !== "known") return [];
      return result.value.kind === "date"
        ? [result.value.value.date]
        : [String(result.value.value)];
    });
    if (access.kind === "reuse" && !visible.length) return [];
    const text = visible.join(" ").toLowerCase();
    if (!words.every((word) => text.includes(word))) return [];
    return [{ id: record.id, kind: record.kind, details }];
  });
}
