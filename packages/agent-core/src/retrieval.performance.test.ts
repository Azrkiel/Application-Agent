import { expect, it } from "vitest";
import type { Fact } from "@application-agent/contracts";
import type { Memory } from "@application-agent/memory";
import { prepareDraft } from "./index";

it("retrieves evidence from 10,000 local facts within the p95 target", () => {
  const ownerId = crypto.randomUUID();
  const instant = "2026-12-03T00:00:00.000Z";
  const facts = Array.from(
    { length: 10_000 },
    (_, index): Fact => ({
      ownerId,
      id: crypto.randomUUID(),
      schemaVersion: 1,
      revision: 1,
      createdAt: instant,
      updatedAt: instant,
      canonicalKey: `project.${index}`,
      state: "confirmed",
      value: {
        kind: "text",
        value: `I reviewed the test measurements for project reference fixture${index}.`,
      },
      scope: { kind: "global" },
      sourceSpanIds: [],
      sensitivity: "ordinary",
      sharingConsent: false,
      confirmationId: crypto.randomUUID(),
    }),
  );
  const memory: Memory = {
    ownerId,
    revision: 1,
    schemaVersion: 1,
    facts,
    documents: [],
    spans: [],
  };

  const samples: number[] = [];
  for (let index = 0; index < 35; index++) {
    const target = (index * 941) % facts.length;
    const start = performance.now();
    const { packet } = prepareDraft(
      memory,
      {},
      {
        fieldId: "benchmark",
        label: `Describe project reference fixture${target}`,
      },
      {
        assistanceAllowed: true,
        sharing: "local",
        canonicalKey: "project reference",
      },
    );
    const duration = performance.now() - start;
    expect(packet.evidence[0]?.factId).toBe(facts[target].id);
    if (index >= 5) samples.push(duration);
  }

  samples.sort((a, b) => a - b);
  const p95 = samples[Math.ceil(samples.length * 0.95) - 1];
  console.info(
    `10,000-fact local draft lookup p95: ${p95.toFixed(2)} ms (30 samples)`,
  );
  expect(p95).toBeLessThan(200);
});
