import { z } from "zod";

export const SCHEMA_VERSION = 1;

const id = z.uuid();
const supportedYear = /^(?!0000)/;
const timestamp = z.iso.datetime({ precision: 3 }).regex(supportedYear);
const revision = z.number().int().positive();
const offset = z.number().int().nonnegative();
const nonempty = z.string().min(1);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const sensitivity = z.enum(["ordinary", "sensitive", "unknown"]);

const record = {
  id,
  ownerId: id,
  schemaVersion: z.literal(SCHEMA_VERSION),
  createdAt: timestamp,
  updatedAt: timestamp,
  revision,
  deletedAt: timestamp.optional(),
};

export const scopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("global") }),
  z.strictObject({ kind: z.literal("employer"), id: nonempty }),
  z.strictObject({ kind: z.literal("application"), id }),
  z.strictObject({ kind: z.literal("question"), id: nonempty }),
  z.strictObject({ kind: z.literal("never") }),
]);

export const factValueSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), value: nonempty }),
  z.strictObject({
    kind: z.literal("number"),
    value: z.number().min(-Number.MAX_VALUE).max(Number.MAX_VALUE),
  }),
  z.strictObject({ kind: z.literal("boolean"), value: z.boolean() }),
  z.strictObject({
    kind: z.literal("date"),
    value: z.discriminatedUnion("precision", [
      z.strictObject({
        precision: z.literal("year"),
        date: z.string().regex(/^(?!0000)[0-9]{4}$/),
      }),
      z.strictObject({
        precision: z.literal("month"),
        date: z.string().regex(/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/),
      }),
      z.strictObject({
        precision: z.literal("day"),
        date: z.iso.date().regex(supportedYear),
      }),
    ]),
  }),
]);

const fact = {
  ...record,
  canonicalKey: nonempty,
  value: factValueSchema,
  units: nonempty.optional(),
  entityId: id.optional(),
  scope: scopeSchema,
  sensitivity,
  sourceSpanIds: z.array(id),
  sharingConsent: z.boolean(),
  observedAt: timestamp.optional(),
  validUntil: timestamp.optional(),
  supersedesId: id.optional(),
};

export const factSchema = z.discriminatedUnion("state", [
  z.strictObject({
    ...fact,
    state: z.literal("candidate"),
    sourceSpanIds: z.array(id).min(1),
  }),
  z.strictObject({
    ...fact,
    state: z.literal("confirmed"),
    confirmationId: id,
  }),
  z.strictObject({
    ...fact,
    state: z.enum(["contested", "superseded", "declined"]),
    confirmationId: id.optional(),
  }),
]);

export const sourceDocumentSchema = z.strictObject({
  ...record,
  kind: z.enum(["resume", "essay", "notes", "other"]),
  title: nonempty,
  contentHash: digest,
  parserVersion: nonempty,
  rawRef: nonempty,
  text: z.string(),
  importedAt: timestamp,
  sharingConsent: z.boolean(),
});

export const sourceSpanSchema = z
  .strictObject({
    ...record,
    sourceId: id,
    sourceRevision: revision,
    page: revision.optional(),
    paragraph: revision.optional(),
    start: offset,
    end: revision,
    quote: nonempty,
  })
  .refine(({ start, end }) => end > start, {
    path: ["end"],
    message: "Span end must be greater than start",
  })
  .describe(
    "Source span offsets define a nonempty range with an exclusive end.",
  );

const origin = z
  .string()
  .regex(/^https?:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::[0-9]{1,5})?$/);

export const applicationSessionSchema = z.strictObject({
  ...record,
  applicationId: id,
  origin,
  platform: nonempty,
  tabId: offset,
  documentId: nonempty,
  state: z.enum([
    "discovered",
    "scanned",
    "resolving",
    "review",
    "clarifying",
    "approved",
    "filling",
    "filled",
    "failed",
    "stale",
    "user-submitted",
    "cancelled",
  ]),
});

const fieldOption = z.strictObject({ value: z.string(), label: nonempty });
const fieldConstraints = z.strictObject({
  minLength: offset.optional(),
  maxLength: offset.optional(),
  min: nonempty.optional(),
  max: nonempty.optional(),
  step: nonempty.optional(),
  pattern: nonempty.optional(),
});

export const fieldSchema = z.strictObject({
  ...record,
  sessionId: id,
  frameId: offset,
  documentId: nonempty,
  fieldId: nonempty,
  label: z.string(),
  type: z.enum([
    "text",
    "textarea",
    "email",
    "tel",
    "url",
    "number",
    "date",
    "select",
    "radio",
    "checkbox",
    "password",
    "file",
    "unsupported",
  ]),
  options: z.array(fieldOption),
  constraints: fieldConstraints,
  existingValuePresent: z.boolean(),
  fingerprint: nonempty,
  sensitivity,
  required: z.boolean(),
});

export const claimEvidenceSchema = z.strictObject({
  factId: id,
  factRevision: revision,
  spanIds: z.array(id),
  claim: nonempty,
});

const proposal = {
  ...record,
  sessionId: id,
  fieldId: nonempty,
  fieldRevision: revision,
  memoryRevision: offset,
  reason: nonempty,
  clarificationId: id.optional(),
  providerVersion: nonempty.optional(),
  promptVersion: nonempty.optional(),
};

export const proposalSchema = z.discriminatedUnion("status", [
  z.strictObject({
    ...proposal,
    status: z.enum(["verified", "draft"]),
    value: nonempty,
    claimEvidence: z.array(claimEvidenceSchema).min(1),
  }),
  z.strictObject({
    ...proposal,
    status: z.enum(["unknown", "manual", "existing", "conflict"]),
    value: z.null(),
    claimEvidence: z.array(claimEvidenceSchema).length(0),
  }),
]);

const clarification = {
  ...record,
  sessionId: id,
  canonicalKey: nonempty,
  question: nonempty,
  fieldIds: z.array(nonempty).min(1),
  blockingReason: nonempty,
};

export const clarificationSchema = z.discriminatedUnion("state", [
  z.strictObject({
    ...clarification,
    state: z.enum(["pending", "skipped", "declined", "cancelled"]),
  }),
  z.strictObject({
    ...clarification,
    state: z.literal("answered"),
    answerFactId: id,
  }),
]);

const providerJob = {
  ...record,
  kind: z.enum(["ingest", "draft"]),
  requestedAt: timestamp,
  deadlineAt: timestamp,
};

export const providerJobSchema = z.discriminatedUnion("status", [
  z.strictObject({
    ...providerJob,
    status: z.enum(["queued", "running", "succeeded", "cancelled"]),
  }),
  z.strictObject({
    ...providerJob,
    status: z.literal("failed"),
    errorCode: z.string().regex(/^[a-z][a-z0-9_]*$/),
  }),
]);

export const approvalSchema = z.strictObject({
  ...record,
  proposalId: id,
  proposalHash: digest,
  fieldFingerprint: nonempty,
  sessionId: id,
  approvedAt: timestamp,
  revokedAt: timestamp.optional(),
});

export const recordSchemas = {
  fact: factSchema,
  sourceDocument: sourceDocumentSchema,
  sourceSpan: sourceSpanSchema,
  applicationSession: applicationSessionSchema,
  field: fieldSchema,
  proposal: proposalSchema,
  clarification: clarificationSchema,
  providerJob: providerJobSchema,
  approval: approvalSchema,
} as const;

export type Scope = z.infer<typeof scopeSchema>;
export type FactValue = z.infer<typeof factValueSchema>;
export type Fact = z.infer<typeof factSchema>;
export type SourceDocument = z.infer<typeof sourceDocumentSchema>;
export type SourceSpan = z.infer<typeof sourceSpanSchema>;
export type ApplicationSession = z.infer<typeof applicationSessionSchema>;
export type Field = z.infer<typeof fieldSchema>;
export type ClaimEvidence = z.infer<typeof claimEvidenceSchema>;
export type Proposal = z.infer<typeof proposalSchema>;
export type Clarification = z.infer<typeof clarificationSchema>;
export type ProviderJob = z.infer<typeof providerJobSchema>;
export type Approval = z.infer<typeof approvalSchema>;
