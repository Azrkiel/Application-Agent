import {
  experienceSchema,
  interviewStateSchema,
  storySchema,
} from "@application-agent/applicant";
import Dexie, { type EntityTable } from "dexie";
import { z } from "zod";
import {
  factSchema,
  sourceDocumentSchema,
  sourceSpanSchema,
  type Fact,
  type Scope,
} from "@application-agent/contracts";

const MAX_BYTES = 32 * 1024 * 1024;
const ITERATIONS = 600_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const writingArtifactSchema = z.strictObject({
  id: z.uuid(),
  applicationId: z.uuid(),
  createdAt: z.iso.datetime({ precision: 3 }),
  question: z.string().min(1).max(512),
  value: z.string().min(1).max(10000),
  evidence: z
    .array(
      z.strictObject({
        factId: z.uuid(),
        factRevision: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(6),
});

const memorySchema = z.strictObject({
  schemaVersion: z.literal(1),
  ownerId: z.uuid(),
  revision: z.number().int().nonnegative(),
  facts: z.array(factSchema),
  documents: z.array(sourceDocumentSchema),
  spans: z.array(sourceSpanSchema),
  interview: interviewStateSchema.optional(),
  stories: z.array(storySchema).optional(),
  experiences: z.array(experienceSchema).optional(),
  writingArtifacts: z.array(writingArtifactSchema).max(1000).optional(),
});
export type Memory = z.infer<typeof memorySchema>;

const envelopeSchema = z.strictObject({
  version: z.union([z.literal(1), z.literal(2)]),
  ownerId: z.uuid(),
  revision: z.number().int().nonnegative(),
  salt: z.base64().length(24),
  nonce: z.base64().length(16),
  ciphertext: z
    .base64()
    .min(24)
    .max(Math.ceil((MAX_BYTES + 16) / 3) * 4),
});
type Envelope = z.infer<typeof envelopeSchema>;

function sameEnvelope(current: Envelope | undefined, expected: Envelope) {
  return (
    current?.version === expected.version &&
    current.ownerId === expected.ownerId &&
    current.revision === expected.revision &&
    current.salt === expected.salt &&
    current.nonce === expected.nonce &&
    current.ciphertext === expected.ciphertext
  );
}

function decode(encoded: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
}

function encode(bytes: Uint8Array) {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(""));
}

async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (passphrase.length < 12)
    throw new Error("Use a passphrase of at least 12 characters.");
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: ITERATIONS, salt },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function metadata({
  version,
  ownerId,
  revision,
  salt,
}: Omit<Envelope, "nonce" | "ciphertext">) {
  const header = [version, ownerId, revision, salt];
  return encoder.encode(
    JSON.stringify(
      version === 1 ? header : ["application-agent:vault", ...header],
    ),
  );
}

function validateMemory(input: unknown): Memory {
  const memory = memorySchema.parse(input);
  const entries = [
    ...memory.facts,
    ...memory.documents,
    ...memory.spans,
    ...(memory.experiences ?? []),
  ];
  if (
    (memory.interview && memory.interview.ownerId !== memory.ownerId) ||
    memory.stories?.some((story) => story.ownerId !== memory.ownerId) ||
    !uniqueIds(memory.stories ?? []) ||
    !uniqueIds(memory.writingArtifacts ?? [])
  ) {
    throw new Error(
      "Invalid interview or story ownership or duplicate record IDs.",
    );
  }

  if (
    entries.some((entry) => entry.ownerId !== memory.ownerId) ||
    !uniqueIds(entries)
  ) {
    throw new Error("Invalid memory record ownership or duplicate record IDs.");
  }

  const docs = new Map(
    memory.documents.map((document) => [document.id, document]),
  );
  const spans = new Set(memory.spans.map((span) => span.id));
  for (const span of memory.spans) {
    const document = docs.get(span.sourceId);
    if (
      !document ||
      document.revision !== span.sourceRevision ||
      span.start >= span.end ||
      document.text.slice(span.start, span.end) !== span.quote
    ) {
      throw new Error("Invalid source span.");
    }
  }
  if (
    memory.facts.some((fact) => fact.sourceSpanIds.some((id) => !spans.has(id)))
  ) {
    throw new Error("Fact references missing evidence.");
  }
  return memory;
}

function uniqueIds(entries: readonly { id: string }[]) {
  return new Set(entries.map(({ id }) => id)).size === entries.length;
}

async function encrypt(
  memory: Memory,
  key: CryptoKey,
  salt: string,
): Promise<Envelope> {
  const bytes = encoder.encode(JSON.stringify(memory));
  if (bytes.length > MAX_BYTES)
    throw new Error("Memory exceeds the supported size.");
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const header = {
    version: 2 as const,
    ownerId: memory.ownerId,
    revision: memory.revision,
    salt,
  };
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: metadata(header) },
    key,
    bytes,
  );
  return {
    ...header,
    nonce: encode(nonce),
    ciphertext: encode(new Uint8Array(ciphertext)),
  };
}

async function unlock(envelope: Envelope, passphrase: string) {
  const salt = decode(envelope.salt);
  if (salt.length !== 16 || decode(envelope.nonce).length !== 12)
    throw new Error("Invalid encrypted memory format.");
  const key = await derive(passphrase, salt);
  let bytes: ArrayBuffer;
  try {
    bytes = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: decode(envelope.nonce),
        additionalData: metadata(envelope),
      },
      key,
      decode(envelope.ciphertext),
    );
  } catch {
    throw new Error("Incorrect passphrase or damaged encrypted memory.");
  }

  const memory = validateMemory(JSON.parse(decoder.decode(bytes)));
  if (
    memory.ownerId !== envelope.ownerId ||
    memory.revision !== envelope.revision
  ) {
    throw new Error("Invalid encrypted memory metadata.");
  }
  return { key, memory };
}

export class MemoryConflict extends Error {
  constructor() {
    super(
      "Memory changed in another session. Unlock again to load the current revision.",
    );
  }
}

interface VaultRepository {
  readEnvelope(ownerId: string): Promise<Envelope | undefined>;
  commitEnvelope(
    previous: Envelope,
    next: Envelope | undefined,
    isUnlocked: () => boolean,
  ): Promise<void>;
}

export class MemoryDatabase extends Dexie implements VaultRepository {
  declare vaults: EntityTable<Envelope, "ownerId">;

  constructor(name = "application-agent-memory") {
    super(name);
    this.version(1).stores({ vaults: "ownerId" });
  }

  listOwners() {
    return this.vaults.toCollection().primaryKeys();
  }

  readEnvelope(ownerId: string) {
    return this.vaults.get(ownerId);
  }

  async commitEnvelope(
    previous: Envelope,
    next: Envelope | undefined,
    isUnlocked: () => boolean,
  ) {
    await this.transaction("rw", this.vaults, async () => {
      const current = await this.readEnvelope(previous.ownerId);
      if (!isUnlocked() || !sameEnvelope(current, previous))
        throw new MemoryConflict();
      if (next) {
        await this.vaults.put(next);
      } else {
        await this.vaults.delete(previous.ownerId);
      }
    });
  }

  async create(passphrase: string) {
    const ownerId = crypto.randomUUID();
    const memory: Memory = {
      schemaVersion: 1,
      ownerId,
      revision: 0,
      facts: [],
      documents: [],
      spans: [],
    };
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await derive(passphrase, salt);
    const envelope = await encrypt(memory, key, encode(salt));
    await this.vaults.add(envelope);
    return new MemorySession(this, envelope, key, memory);
  }

  async openVault(ownerId: string, passphrase: string) {
    const row = await this.readEnvelope(ownerId);
    if (!row) throw new Error("Memory vault is missing.");
    const envelope = envelopeSchema.parse(row);
    const { key, memory } = await unlock(envelope, passphrase);
    return new MemorySession(this, envelope, key, memory);
  }

  async previewRestore(backup: string, passphrase: string) {
    if (backup.length > MAX_BYTES * 2)
      throw new Error("Backup exceeds the supported size.");
    const envelope = envelopeSchema.parse(JSON.parse(backup));
    const { key, memory } = await unlock(envelope, passphrase);
    const exists = Boolean(await this.readEnvelope(memory.ownerId));
    // Derive the copy's key during preview so the confirmation action never
    // needs to retain or read the passphrase.
    const copy = exists
      ? await prepareRestoreCopy(memory, passphrase)
      : undefined;
    return {
      ownerId: memory.ownerId,
      facts: memory.facts.length,
      documents: memory.documents.length,
      exists,
      // add() rejects a duplicate owner, including a vault created since preview.
      restore: async () => {
        // A restored vault is a new durable instance, even if the deleted
        // vault's exact encrypted backup is being restored.
        const restored = await encrypt(memory, key, envelope.salt);
        await this.vaults.add(restored);
        return new MemorySession(this, restored, key, memory);
      },
      restoreAsCopy: async () => {
        if (!copy) throw new Error("Preview the duplicate backup again.");
        // Concurrent confirmations attempt to add the same owner key.
        await this.vaults.add(copy.envelope);
        return new MemorySession(this, copy.envelope, copy.key, copy.memory);
      },
      previewReconciliation: async (currentPassphrase: string) => {
        if (!exists) throw new Error("Preview a backup for an existing vault.");
        const session = await this.openVault(memory.ownerId, currentPassphrase);
        try {
          return prepareReconciliation(session, memory);
        } catch (error) {
          session.lock();
          throw error;
        }
      },
    };
  }
}

async function prepareRestoreCopy(backup: Memory, passphrase: string) {
  const ownerId = crypto.randomUUID();
  const memory = validateMemory({
    ...backup,
    ownerId,
    facts: backup.facts.map((fact) => ({ ...fact, ownerId })),
    documents: backup.documents.map((document) => ({ ...document, ownerId })),
    spans: backup.spans.map((span) => ({ ...span, ownerId })),
    interview: backup.interview && { ...backup.interview, ownerId },
    stories: backup.stories?.map((story) => ({ ...story, ownerId })),
    experiences: backup.experiences?.map((experience) => ({
      ...experience,
      ownerId,
    })),
  });
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await derive(passphrase, salt);
  const envelope = await encrypt(memory, key, encode(salt));
  return { memory, key, envelope };
}

type RecordByKind = {
  facts: Memory["facts"][number];
  documents: Memory["documents"][number];
  spans: Memory["spans"][number];
  interview: NonNullable<Memory["interview"]>;
  stories: NonNullable<Memory["stories"]>[number];
  experiences: NonNullable<Memory["experiences"]>[number];
  writingArtifacts: NonNullable<Memory["writingArtifacts"]>[number];
};

type VaultRecord = {
  [Kind in keyof RecordByKind]: { kind: Kind; record: RecordByKind[Kind] };
}[keyof RecordByKind];

export type ReconciliationDifference = {
  key: string;
  current?: VaultRecord;
  backup?: VaultRecord;
  unavailableReason?: string;
};

function sectionRecords(memory: Memory) {
  const records = new Map<string, VaultRecord>();
  const add = <Kind extends Exclude<keyof RecordByKind, "interview">>(
    kind: Kind,
    entries: readonly RecordByKind[Kind][],
  ) => {
    for (const record of entries) {
      records.set(kind + "/" + record.id, { kind, record } as VaultRecord);
    }
  };
  add("facts", memory.facts);
  add("documents", memory.documents);
  add("spans", memory.spans);
  add("stories", memory.stories ?? []);
  add("experiences", memory.experiences ?? []);
  add("writingArtifacts", memory.writingArtifacts ?? []);
  if (memory.interview) {
    records.set("interview", { kind: "interview", record: memory.interview });
  }
  return records;
}

function sameRecord(first: unknown, second: unknown) {
  return first === second || JSON.stringify(first) === JSON.stringify(second);
}

function backupRestriction(
  current: VaultRecord | undefined,
  backup: VaultRecord | undefined,
) {
  if (!backup) return "Missing from backup. Keep the current record.";
  if (!current) return;
  if (
    "deletedAt" in current.record &&
    current.record.deletedAt &&
    !("deletedAt" in backup.record && backup.record.deletedAt)
  ) {
    return "Keep the current deletion.";
  }
  if (
    "revision" in current.record &&
    "revision" in backup.record &&
    backup.record.revision < current.record.revision
  ) {
    return "Keep the newer record revision.";
  }
}

function prepareReconciliation(session: MemorySession, backup: Memory) {
  const current = session.snapshot();
  const currentRecords = sectionRecords(current);
  const backupRecords = sectionRecords(backup);
  const differences = new Map<string, ReconciliationDifference>();
  for (const key of new Set([
    ...currentRecords.keys(),
    ...backupRecords.keys(),
  ])) {
    const existing = currentRecords.get(key);
    const incoming = backupRecords.get(key);
    if (!sameRecord(existing, incoming)) {
      differences.set(key, {
        key,
        current: existing,
        backup: incoming,
        unavailableReason: backupRestriction(existing, incoming),
      });
    }
  }
  let committed = false;
  return {
    currentRevision: current.revision,
    backupRevision: backup.revision,
    differences: structuredClone([...differences.values()]),
    cancel: () => {
      if (!committed) session.lock();
    },
    commit: async (useBackup: readonly string[]) => {
      const selections = new Set(useBackup);
      if (!selections.size)
        throw new Error("Choose at least one backup version.");
      if (
        [...selections].some((key) => {
          const difference = differences.get(key);
          return !difference?.backup || difference.unavailableReason;
        })
      ) {
        throw new Error(
          "Choose only backup versions available in this preview.",
        );
      }
      await session.update((draft) => {
        if (draft.revision !== current.revision) throw new MemoryConflict();
        const records = new Map(currentRecords);
        for (const key of selections) {
          const incoming = backupRecords.get(key);
          if (incoming) records.set(key, incoming);
        }
        applyReconciliation(
          draft,
          records,
          selections,
          differences,
          currentRecords,
          backupRecords,
        );
      });
      committed = true;
      return session;
    },
  };
}

function applyReconciliation(
  draft: Memory,
  records: ReadonlyMap<string, VaultRecord>,
  selections: ReadonlySet<string>,
  differences: ReadonlyMap<string, ReconciliationDifference>,
  current: ReadonlyMap<string, VaultRecord>,
  backup: ReadonlyMap<string, VaultRecord>,
) {
  draft.facts = [];
  draft.documents = [];
  draft.spans = [];
  delete draft.interview;
  delete draft.stories;
  delete draft.experiences;
  delete draft.writingArtifacts;
  for (const [key, entry] of records) {
    const fromBackup = selections.has(key);
    const origin = fromBackup ? backup : current;
    const matchesOrigin = (recordKey: string) =>
      !differences.has(recordKey) ||
      records.get(recordKey) === origin.get(recordKey);
    const keepSource = (sourceKey: string) => {
      if (!records.has(sourceKey) || !matchesOrigin(sourceKey)) {
        throw new Error(
          "These choices would change a record’s source evidence. Select matching source and evidence versions.",
        );
      }
    };
    const keepFactReference = (id: string, revision: number) => {
      const factKey = "facts/" + id;
      const original = origin.get(factKey);
      const selected = records.get(factKey);
      const wasCurrent =
        original?.kind === "facts" && original.record.revision === revision;
      const isCurrent =
        selected?.kind === "facts" && selected.record.revision === revision;
      // Existing citations can become stale after a correction. A citation
      // must never become current for an unrelated version with the same ID.
      if (
        (isCurrent || (fromBackup && wasCurrent)) &&
        !matchesOrigin(factKey)
      ) {
        throw new Error(
          "These choices would change a revision-bound citation. Select matching fact and citation versions.",
        );
      }
      if (isCurrent) {
        for (const spanId of selected.record.sourceSpanIds) {
          const spanKey = "spans/" + spanId;
          keepSource(spanKey);
          const span = records.get(spanKey);
          if (span?.kind === "spans")
            keepSource("documents/" + span.record.sourceId);
        }
      }
    };
    switch (entry.kind) {
      case "facts":
        for (const id of entry.record.sourceSpanIds) keepSource("spans/" + id);
        draft.facts.push(entry.record);
        break;
      case "documents":
        draft.documents.push(entry.record);
        break;
      case "spans":
        keepSource("documents/" + entry.record.sourceId);
        draft.spans.push(entry.record);
        break;
      case "interview":
        for (const decision of entry.record.decisions) {
          if (decision.kind === "confirmed") {
            keepFactReference(decision.factId, decision.factRevision);
          }
        }
        draft.interview = entry.record;
        break;
      case "stories":
        for (const part of Object.values(entry.record.parts)) {
          keepFactReference(part.factId, part.revision);
        }
        (draft.stories ??= []).push(entry.record);
        break;
      case "experiences":
        for (const field of Object.values(entry.record.fields)) {
          keepFactReference(field.factId, field.factRevision);
        }
        (draft.experiences ??= []).push(entry.record);
        break;
      case "writingArtifacts":
        for (const evidence of entry.record.evidence) {
          keepFactReference(evidence.factId, evidence.factRevision);
        }
        (draft.writingArtifacts ??= []).push(entry.record);
        break;
    }
  }
}

export class MemorySession {
  #key: CryptoKey | undefined;
  #memory: Memory | undefined;
  #envelope: Envelope;

  constructor(
    private readonly repository: VaultRepository,
    envelope: Envelope,
    key: CryptoKey,
    memory: Memory,
  ) {
    this.#envelope = envelope;
    this.#key = key;
    this.#memory = memory;
  }

  snapshot() {
    if (!this.#memory) throw new Error("Unlock memory first.");
    return structuredClone(this.#memory);
  }

  lock() {
    this.#memory = undefined;
    this.#key = undefined;
  }

  async update(change: (memory: Memory) => void) {
    const key = this.#key;
    if (!key) throw new Error("Unlock memory first.");
    const previous = this.#envelope;
    const draft = this.snapshot();
    change(draft);
    draft.ownerId = previous.ownerId;
    draft.revision = previous.revision + 1;
    const next = validateMemory(draft);
    const envelope = await encrypt(next, key, previous.salt);

    await this.repository.commitEnvelope(
      previous,
      envelope,
      () => this.#key === key,
    );
    this.#envelope = envelope;
    if (this.#key === key) this.#memory = next;
    return envelope.revision;
  }

  async assertCurrent(expectedRevision = this.#envelope.revision) {
    const previous = this.#envelope;
    const current = await this.repository.readEnvelope(previous.ownerId);
    if (
      !this.#key ||
      previous.revision !== expectedRevision ||
      !sameEnvelope(current, previous)
    ) {
      throw new MemoryConflict();
    }
  }

  async exportEncrypted() {
    await this.assertCurrent();
    return JSON.stringify(this.#envelope);
  }

  async deleteVault() {
    const key = this.#key;
    await this.repository.commitEnvelope(
      this.#envelope,
      undefined,
      () => Boolean(key) && this.#key === key,
    );
    this.lock();
  }
}

export type LookupScope = {
  employer?: string;
  application?: string;
  question?: string;
};

function permits(scope: Scope, context: LookupScope) {
  switch (scope.kind) {
    case "global":
      return true;
    case "never":
      return false;
    default:
      return scope.id === context[scope.kind];
  }
}

export function eligibleFacts(
  memory: Memory,
  context: LookupScope,
  now = new Date(),
): Fact[] {
  const instant = now.toISOString();
  const spans = new Map(memory.spans.map((span) => [span.id, span]));
  const documents = new Map(
    memory.documents.map((source) => [source.id, source]),
  );
  const validSpans = new Set<string>();
  for (const span of spans.values()) {
    const source = documents.get(span.sourceId);
    if (
      (source?.kind === "resume" || source?.kind === "notes") &&
      source.ownerId === memory.ownerId &&
      span.ownerId === memory.ownerId &&
      !source.deletedAt &&
      !span.deletedAt &&
      source.revision === span.sourceRevision &&
      span.start >= 0 &&
      span.end > span.start &&
      span.end <= source.text.length &&
      source.text.slice(span.start, span.end) === span.quote
    ) {
      validSpans.add(span.id);
    }
  }
  return memory.facts.filter(
    (fact) =>
      fact.ownerId === memory.ownerId &&
      fact.state === "confirmed" &&
      !fact.deletedAt &&
      fact.sensitivity === "ordinary" &&
      (!fact.validUntil || fact.validUntil > instant) &&
      permits(fact.scope, context) &&
      fact.sourceSpanIds.every((id) => validSpans.has(id)),
  );
}
