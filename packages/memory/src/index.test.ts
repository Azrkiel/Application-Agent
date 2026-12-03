import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  Fact,
  SourceDocument,
  SourceSpan,
} from "@application-agent/contracts";
import {
  createExperience,
  createInterview,
  createStory,
  readExperienceField,
  setExperienceField,
} from "@application-agent/applicant";
import {
  eligibleFacts,
  MemoryConflict,
  MemoryDatabase,
  type MemorySession,
} from "./index";

const secret = "synthetic strict passphrase";
const time = "2026-12-03T12:00:00.000Z";

function fact(ownerId: string, overrides: Partial<Fact> = {}): Fact {
  return {
    ownerId,
    id: crypto.randomUUID(),
    revision: 1,
    schemaVersion: 1,
    createdAt: time,
    updatedAt: time,
    canonicalKey: "email",
    value: { kind: "text", value: "synthetic@example.test" },
    scope: { kind: "global" },
    state: "confirmed",
    confirmationId: crypto.randomUUID(),
    sourceSpanIds: [],
    sensitivity: "ordinary",
    sharingConsent: false,
    ...overrides,
  } as Fact;
}

describe("encrypted applicant memory", () => {
  let database: MemoryDatabase;
  let fork: MemoryDatabase;

  beforeEach(() => {
    database = new MemoryDatabase("test-" + crypto.randomUUID());
    fork = new MemoryDatabase("test-" + crypto.randomUUID());
  });
  afterEach(async () => {
    await Promise.all([database.delete(), fork.delete()]);
  });

  async function forkVault(session: MemorySession) {
    return (
      await fork.previewRestore(await session.exportEncrypted(), secret)
    ).restore();
  }

  it("roundtrips through a restart and hides plaintext from IndexedDB", async () => {
    const session = await database.create(secret);
    const owner = session.snapshot().ownerId;
    await session.update((memory) => memory.facts.push(fact(owner)));
    const [row] = await database.vaults.toArray();
    expect(JSON.stringify(row)).not.toContain("synthetic@example.test");
    expect(JSON.stringify(row)).not.toContain(secret);
    session.lock();
    database.close();
    database = new MemoryDatabase(database.name);
    await expect(
      database.openVault(owner, "synthetic wrong passphrase"),
    ).rejects.toThrow(/Incorrect passphrase/);
    const restarted = await database.openVault(owner, secret);
    expect(restarted.snapshot()).toMatchObject({
      ownerId: owner,
      revision: 1,
      facts: [{ canonicalKey: "email" }],
    });
  });

  it("atomically rejects stale writes, invalid references and foreign ownership", async () => {
    const session = await database.create(secret);
    const owner = session.snapshot().ownerId;
    const stale = await database.openVault(owner, secret);
    await expect(
      session.update((memory) => memory.facts.push(fact(crypto.randomUUID()))),
    ).rejects.toThrow(/ownership/);
    await expect(
      session.update((memory) =>
        memory.facts.push(
          fact(owner, { sourceSpanIds: [crypto.randomUUID()] }),
        ),
      ),
    ).rejects.toThrow(/missing evidence/);
    expect(session.snapshot().revision).toBe(0);
    await session.update((memory) => memory.facts.push(fact(owner)));
    await expect(
      stale.update((memory) => {
        memory.facts = [];
      }),
    ).rejects.toBeInstanceOf(MemoryConflict);
    await expect(stale.assertCurrent(0)).rejects.toBeInstanceOf(MemoryConflict);
    expect(
      (await database.openVault(owner, secret)).snapshot().facts,
    ).toHaveLength(1);
  });

  it("rejects stale vault operations when stored metadata changes without a new ciphertext", async () => {
    const session = await database.create(secret);
    const { ownerId } = session.snapshot();
    expect(await database.vaults.update(ownerId, { revision: 1 })).toBe(1);
    const altered = await database.vaults.get(ownerId);

    await expect(session.exportEncrypted()).rejects.toBeInstanceOf(
      MemoryConflict,
    );
    await expect(
      session.update((memory) => memory.facts.push(fact(ownerId))),
    ).rejects.toBeInstanceOf(MemoryConflict);
    await expect(session.deleteVault()).rejects.toBeInstanceOf(MemoryConflict);
    expect(session.snapshot().revision).toBe(0);
    expect(await database.vaults.get(ownerId)).toEqual(altered);
  });

  it("previews, restores and deletes an authenticated backup", async () => {
    const session = await database.create(secret);
    const owner = session.snapshot().ownerId;
    await session.update((memory) => memory.facts.push(fact(owner)));
    const backup = await session.exportEncrypted();
    const altered = JSON.parse(backup);
    altered.revision++;
    await expect(
      database.previewRestore(JSON.stringify(altered), secret),
    ).rejects.toThrow(/damaged/);
    const existing = await database.previewRestore(backup, secret);
    expect(existing).toMatchObject({ ownerId: owner, exists: true, facts: 1 });
    await expect(existing.restore()).rejects.toThrow();
    await session.deleteVault();
    expect(await database.listOwners()).toEqual([]);
    const preview = await database.previewRestore(backup, secret);
    expect(preview.exists).toBe(false);
    const restored = await preview.restore();
    expect(restored.snapshot().facts).toHaveLength(1);
    expect(() => session.snapshot()).toThrow(/Unlock/);
  });

  it("restores a duplicate as a separately encrypted copy without broadening scopes", async () => {
    const original = await database.create(secret);
    const ownerId = original.snapshot().ownerId;
    const applicationId = crypto.randomUUID();
    const scopedFact = fact(ownerId, {
      canonicalKey: "organization",
      value: { kind: "text", value: "Synthetic Lab" },
      scope: { kind: "application", id: applicationId },
    });
    const quote = "Synthetic Lab";
    const sourceId = crypto.randomUUID();
    const spanId = crypto.randomUUID();
    const metadata = {
      ownerId,
      schemaVersion: 1 as const,
      revision: 1,
      createdAt: time,
      updatedAt: time,
    };
    await original.update((memory) => {
      memory.documents.push({
        ...metadata,
        id: sourceId,
        kind: "notes",
        title: "Synthetic notes",
        contentHash: "0".repeat(64),
        parserVersion: "1",
        rawRef: "synthetic",
        text: quote,
        importedAt: time,
        sharingConsent: false,
      });
      memory.spans.push({
        ...metadata,
        id: spanId,
        sourceId,
        sourceRevision: 1,
        start: 0,
        end: quote.length,
        quote,
      });
      memory.facts.push({ ...scopedFact, sourceSpanIds: [spanId] });
      memory.interview = createInterview(ownerId);
      memory.stories = [createStory(ownerId, crypto.randomUUID())];
      memory.experiences = [
        setExperienceField(
          createExperience(
            ownerId,
            crypto.randomUUID(),
            "project",
            new Date(time),
          ),
          "organization",
          scopedFact,
          new Date(time),
        ),
      ];
    });
    const backup = await original.exportEncrypted();
    const preview = await database.previewRestore(backup, secret);
    expect(preview.exists).toBe(true);

    // An edit to the live vault after preview must survive a copy restore.
    await original.update((memory) => memory.facts.push(fact(ownerId)));
    const originalBeforeCopy = await original.exportEncrypted();
    const outcomes = await Promise.allSettled([
      preview.restoreAsCopy(),
      preview.restoreAsCopy(),
    ]);
    const [succeeded] = outcomes.filter(
      (outcome) => outcome.status === "fulfilled",
    );
    expect(
      outcomes.filter((outcome) => outcome.status === "rejected"),
    ).toHaveLength(1);
    const copy = succeeded.value;
    const restored = copy.snapshot();
    expect(restored.ownerId).not.toBe(ownerId);
    expect(restored.facts).toEqual([
      { ...scopedFact, ownerId: restored.ownerId, sourceSpanIds: [spanId] },
    ]);
    expect(restored.documents).toMatchObject([
      { id: sourceId, ownerId: restored.ownerId },
    ]);
    expect(restored.spans).toMatchObject([
      { id: spanId, sourceId, ownerId: restored.ownerId },
    ]);
    expect(restored.interview?.ownerId).toBe(restored.ownerId);
    expect(restored.stories?.map((story) => story.ownerId)).toEqual([
      restored.ownerId,
    ]);
    expect(
      restored.experiences?.map((experience) => experience.ownerId),
    ).toEqual([restored.ownerId]);
    const [experience] = restored.experiences ?? [];
    expect(
      readExperienceField(
        experience,
        "organization",
        restored.facts,
        new Date(time),
        {
          kind: "reuse",
        },
      ),
    ).toEqual({ status: "unknown" });
    expect(
      readExperienceField(
        experience,
        "organization",
        restored.facts,
        new Date(time),
        {
          kind: "reuse",
          application: applicationId,
        },
      ).status,
    ).toBe("known");
    expect(eligibleFacts(restored, {})).toEqual([]);
    expect(
      eligibleFacts(restored, { application: applicationId }),
    ).toHaveLength(1);
    expect(await original.exportEncrypted()).toBe(originalBeforeCopy);
    await expect(database.listOwners()).resolves.toHaveLength(2);
    const envelope = JSON.parse(await copy.exportEncrypted());
    expect(envelope.salt).not.toBe(JSON.parse(backup).salt);
    expect(envelope.nonce).not.toBe(JSON.parse(backup).nonce);
    copy.lock();
    const reopened = await database.openVault(restored.ownerId, secret);
    expect(reopened.snapshot()).toEqual(restored);
  });

  it("reconciles only explicitly selected versions and preserves deletions, scope and restart persistence", async () => {
    const session = await database.create(secret);
    const { ownerId } = session.snapshot();
    const disputed = fact(ownerId);
    const previouslyRemoved = fact(ownerId);
    const tombstoned = fact(ownerId);
    const older = fact(ownerId, { scope: { kind: "never" } });
    await session.update((memory) =>
      memory.facts.push(disputed, previouslyRemoved, tombstoned, older),
    );
    const backup = await forkVault(session);
    const application = crypto.randomUUID();
    const incoming = fact(ownerId, {
      scope: { kind: "application", id: application },
    });
    const unchangedCurrent = fact(ownerId, { scope: { kind: "never" } });
    const backupVersion: Fact = {
      ...disputed,
      revision: 2,
      scope: { kind: "never" },
      sharingConsent: false,
      value: { kind: "text", value: "backup@example.test" },
    };
    const currentVersion: Fact = {
      ...disputed,
      revision: 2,
      value: { kind: "text", value: "current@example.test" },
    };
    const newer: Fact = {
      ...older,
      revision: 2,
      value: { kind: "text", value: "newer@example.test" },
    };
    await backup.update((memory) => {
      memory.facts = [
        backupVersion,
        previouslyRemoved,
        tombstoned,
        older,
        incoming,
      ];
    });
    await session.update((memory) => {
      memory.facts = [
        currentVersion,
        { ...tombstoned, revision: 2, deletedAt: time },
        newer,
        unchangedCurrent,
      ];
    });
    const encrypted = await backup.exportEncrypted();
    const before = await session.exportEncrypted();
    await expect(
      database.previewRestore(encrypted, "wrong backup passphrase"),
    ).rejects.toThrow(/Incorrect/);
    await expect(
      database.previewRestore('{"version":1}', secret),
    ).rejects.toThrow();
    const preview = await database.previewRestore(encrypted, secret);
    await expect(
      preview.previewReconciliation("wrong local passphrase"),
    ).rejects.toThrow(/Incorrect/);
    const canceled = await preview.previewReconciliation(secret);
    expect(canceled.differences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "facts/" + disputed.id,
          current: { kind: "facts", record: currentVersion },
          backup: { kind: "facts", record: backupVersion },
        }),
        expect.objectContaining({
          key: "facts/" + tombstoned.id,
          unavailableReason: "Keep the current deletion.",
        }),
        expect.objectContaining({
          key: "facts/" + unchangedCurrent.id,
          unavailableReason: "Missing from backup. Keep the current record.",
        }),
        expect.objectContaining({
          key: "facts/" + older.id,
          unavailableReason: "Keep the newer record revision.",
        }),
      ]),
    );
    canceled.cancel();
    await expect(canceled.commit(["facts/" + disputed.id])).rejects.toThrow(
      /Unlock/,
    );
    expect(await session.exportEncrypted()).toBe(before);
    const merge = await preview.previewReconciliation(secret);
    await expect(merge.commit(["facts/" + tombstoned.id])).rejects.toThrow(
      /available/,
    );
    await expect(merge.commit(["facts/" + older.id])).rejects.toThrow(
      /available/,
    );
    expect(await session.exportEncrypted()).toBe(before);
    const merged = await merge.commit([
      "facts/" + disputed.id,
      "facts/" + incoming.id,
    ]);
    const after = merged.snapshot();
    expect(after.facts).toEqual([
      backupVersion,
      { ...tombstoned, revision: 2, deletedAt: time },
      newer,
      unchangedCurrent,
      incoming,
    ]);
    expect(after.revision).toBe(3);
    expect(eligibleFacts(after, {})).toEqual([]);
    expect(eligibleFacts(after, { application })).toEqual([incoming]);
    expect(await backup.exportEncrypted()).toBe(encrypted);
    await expect(session.exportEncrypted()).rejects.toBeInstanceOf(
      MemoryConflict,
    );
    merged.lock();
    database.close();
    database = new MemoryDatabase(database.name);
    expect((await database.openVault(ownerId, secret)).snapshot()).toEqual(
      after,
    );
  });

  it("checks source versions and revision-bound interview, story, experience and artifact citations", async () => {
    const current = await database.create(secret);
    const { ownerId } = current.snapshot();
    const backup = await forkVault(current);
    const sourceId = crypto.randomUUID();
    const spanId = crypto.randomUUID();
    const factId = crypto.randomUUID();
    const metadata = {
      ownerId,
      schemaVersion: 1 as const,
      revision: 1,
      createdAt: time,
      updatedAt: time,
    };
    for (const [session, quote] of [
      [current, "Current Lab"],
      [backup, "Backup Lab"],
    ] as const) {
      const document: SourceDocument = {
        ...metadata,
        id: sourceId,
        kind: "notes",
        title: quote,
        contentHash: "0".repeat(64),
        parserVersion: "1",
        rawRef: "synthetic",
        text: quote,
        importedAt: time,
        sharingConsent: false,
      };
      const span: SourceSpan = {
        ...metadata,
        id: spanId,
        sourceId,
        sourceRevision: 1,
        start: 0,
        end: quote.length,
        quote,
      };
      const citation = fact(ownerId, {
        id: factId,
        canonicalKey: "organization",
        value: { kind: "text", value: quote },
        sourceSpanIds: [span.id],
      });
      await session.update((memory) => {
        memory.facts.push(citation);
        memory.documents.push(document);
        memory.spans.push(span);
      });
    }
    await backup.update((memory) => {
      memory.interview = {
        ...createInterview(ownerId),
        decisions: [
          {
            kind: "confirmed",
            factId,
            factRevision: 1,
            questionId: "synthetic",
            recordedAt: time,
          },
        ],
      };
      memory.stories = [
        {
          ...createStory(ownerId, crypto.randomUUID()),
          parts: { situation: { factId, revision: 1 } },
        },
      ];
      memory.experiences = [
        setExperienceField(
          createExperience(
            ownerId,
            crypto.randomUUID(),
            "project",
            new Date(time),
          ),
          "organization",
          memory.facts[0],
          new Date(time),
        ),
      ];
      memory.writingArtifacts = [
        {
          id: crypto.randomUUID(),
          applicationId: crypto.randomUUID(),
          createdAt: time,
          question: "Where did you work?",
          value: "Backup Lab",
          evidence: [{ factId, factRevision: 1 }],
        },
      ];
    });
    const before = await current.exportEncrypted();
    const preview = await database.previewRestore(
      await backup.exportEncrypted(),
      secret,
    );
    const merge = await preview.previewReconciliation(secret);
    await expect(merge.commit(["facts/" + factId])).rejects.toThrow(
      /source evidence/,
    );
    const dependentKeys = merge.differences
      .map(({ key }) => key)
      .filter((key) =>
        /^(interview|stories|experiences|writingArtifacts)/.test(key),
      );
    expect(dependentKeys).toHaveLength(4);
    for (const key of dependentKeys) {
      await expect(merge.commit([key])).rejects.toThrow(/revision-bound/);
    }
    expect(await current.exportEncrypted()).toBe(before);
    const merged = await merge.commit(merge.differences.map(({ key }) => key));
    expect(merged.snapshot()).toEqual(backup.snapshot());
  });

  it("rejects competing writes, duplicate confirmations and a deleted destination", async () => {
    const session = await database.create(secret);
    const backup = await forkVault(session);
    const { ownerId } = session.snapshot();
    const incoming = fact(ownerId);
    const keys = ["facts/" + incoming.id];
    await backup.update((memory) => memory.facts.push(incoming));
    const encrypted = await backup.exportEncrypted();
    const preview = await database.previewRestore(encrypted, secret);
    const stale = await preview.previewReconciliation(secret);
    const concurrentFact = fact(ownerId, { scope: { kind: "never" } });
    await session.update((memory) => memory.facts.push(concurrentFact));
    const before = await session.exportEncrypted();
    await expect(stale.commit(keys)).rejects.toBeInstanceOf(MemoryConflict);
    expect(await session.exportEncrypted()).toBe(before);
    const available = await preview.previewReconciliation(secret);
    const results = await Promise.allSettled([
      available.commit(keys),
      available.commit(keys),
    ]);
    const succeeded = results.filter((result) => result.status === "fulfilled");
    expect(succeeded).toHaveLength(1);
    expect(succeeded[0].value.snapshot().facts).toEqual([
      concurrentFact,
      incoming,
    ]);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    await expect(available.commit(keys)).rejects.toBeInstanceOf(MemoryConflict);

    await backup.update((memory) => memory.facts.push(fact(ownerId)));
    const fresh = await database.previewRestore(
      await backup.exportEncrypted(),
      secret,
    );
    const deleted = await fresh.previewReconciliation(secret);
    const localBackup = await succeeded[0].value.exportEncrypted();
    await succeeded[0].value.deleteVault();
    const selected = deleted.differences.filter(({ backup }) =>
      Boolean(backup),
    );
    await expect(
      deleted.commit(selected.map(({ key }) => key)),
    ).rejects.toBeInstanceOf(MemoryConflict);
    expect(await database.listOwners()).toEqual([]);
    const restored = await (
      await database.previewRestore(localBackup, secret)
    ).restore();
    const restoredCiphertext = await restored.exportEncrypted();
    expect(restoredCiphertext).not.toBe(localBackup);
    await expect(
      deleted.commit(selected.map(({ key }) => key)),
    ).rejects.toBeInstanceOf(MemoryConflict);
    expect(await restored.exportEncrypted()).toBe(restoredCiphertext);
    await restored.deleteVault();
    const foreign = await database.create(secret);
    const foreignBefore = await foreign.exportEncrypted();
    const absent = await database.previewRestore(encrypted, secret);
    await expect(absent.previewReconciliation(secret)).rejects.toThrow(
      /existing vault/,
    );
    expect(await foreign.exportEncrypted()).toBe(foreignBefore);
  });

  it("filters cross-owner, expired, sensitive and out-of-scope facts", async () => {
    const session = await database.create(secret);
    const memory = session.snapshot();
    const owner = memory.ownerId;
    const current = crypto.randomUUID();
    const global = fact(owner);
    const local = fact(owner, { scope: { kind: "application", id: current } });
    memory.facts = [
      global,
      local,
      fact(owner, { scope: { kind: "never" } }),
      fact(owner, { scope: { kind: "question", id: "other-question" } }),
      fact(owner, { scope: { kind: "employer", id: "other-employer" } }),
      fact(owner, { validUntil: time }),
      fact(owner, { deletedAt: time }),
      fact(owner, { sensitivity: "sensitive" }),
      fact(crypto.randomUUID()),
    ];
    const instant = new Date(time);
    expect(eligibleFacts(memory, {}, instant)).toEqual([global]);
    expect(eligibleFacts(memory, { application: current }, instant)).toEqual([
      global,
      local,
    ]);
  });
});
