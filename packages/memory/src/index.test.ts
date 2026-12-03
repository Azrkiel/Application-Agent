import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Fact } from "@application-agent/contracts";
import { eligibleFacts, MemoryConflict, MemoryDatabase } from "./index";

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

  beforeEach(() => {
    database = new MemoryDatabase("test-" + crypto.randomUUID());
  });
  afterEach(async () => {
    await database.delete();
  });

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
