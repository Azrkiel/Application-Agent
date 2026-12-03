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
  version: z.literal(1),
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
  return encoder.encode(JSON.stringify([version, ownerId, revision, salt]));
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
    memory.stories?.some((story) => story.ownerId !== memory.ownerId)
  ) {
    throw new Error("Invalid applicant interview or story ownership.");
  }

  if (
    entries.some((entry) => entry.ownerId !== memory.ownerId) ||
    new Set(entries.map((entry) => entry.id)).size !== entries.length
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
    version: 1 as const,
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

export class MemoryDatabase extends Dexie {
  declare vaults: EntityTable<Envelope, "ownerId">;

  constructor(name = "application-agent-memory") {
    super(name);
    this.version(1).stores({ vaults: "ownerId" });
  }

  listOwners() {
    return this.vaults.toCollection().primaryKeys();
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
    const row = await this.vaults.get(ownerId);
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
    const exists = Boolean(await this.vaults.get(memory.ownerId));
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
        await this.vaults.add(envelope);
        return new MemorySession(this, envelope, key, memory);
      },
      restoreAsCopy: async () => {
        if (!copy) throw new Error("Preview the duplicate backup again.");
        // Concurrent confirmations attempt to add the same owner key.
        await this.vaults.add(copy.envelope);
        return new MemorySession(this, copy.envelope, copy.key, copy.memory);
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

export class MemorySession {
  #key: CryptoKey | undefined;
  #memory: Memory | undefined;
  #envelope: Envelope;

  constructor(
    private readonly database: MemoryDatabase,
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

    await this.database.transaction("rw", this.database.vaults, async () => {
      const current = await this.database.vaults.get(previous.ownerId);
      if (this.#key !== key || current?.ciphertext !== previous.ciphertext)
        throw new MemoryConflict();
      await this.database.vaults.put(envelope);
    });
    this.#envelope = envelope;
    if (this.#key === key) this.#memory = next;
    return envelope.revision;
  }

  async assertCurrent(expectedRevision = this.#envelope.revision) {
    const previous = this.#envelope;
    const current = await this.database.vaults.get(previous.ownerId);
    if (
      !this.#key ||
      previous.revision !== expectedRevision ||
      current?.ciphertext !== previous.ciphertext
    ) {
      throw new MemoryConflict();
    }
  }

  async exportEncrypted() {
    await this.assertCurrent();
    return JSON.stringify(this.#envelope);
  }

  async deleteVault() {
    await this.database.transaction("rw", this.database.vaults, async () => {
      await this.assertCurrent();
      await this.database.vaults.delete(this.#envelope.ownerId);
    });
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
  return memory.facts.filter(
    (fact) =>
      fact.ownerId === memory.ownerId &&
      fact.state === "confirmed" &&
      !fact.deletedAt &&
      fact.sensitivity === "ordinary" &&
      (!fact.validUntil || fact.validUntil > instant) &&
      permits(fact.scope, context),
  );
}
