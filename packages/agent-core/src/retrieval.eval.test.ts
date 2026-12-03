import { expect, it } from "vitest";
import type { Fact } from "@application-agent/contracts";
import type { Memory } from "@application-agent/memory";
import { prepareDraft } from "./index";

const corpus = [
  ["sheet metal", "I cut sheet metal blanks for a lamp bracket."],
  ["thermal cycling", "I tested a solder joint through thermal cycling."],
  ["database indexing", "I compared database indexing strategies in SQLite."],
  ["urban forestry", "I cataloged trees for the urban forestry survey."],
  [
    "software localization",
    "I reviewed Spanish strings during software localization.",
  ],
  ["signal filtering", "I tested signal filtering for a vibration sensor."],
  ["robot navigation", "I mapped obstacles for a robot navigation demo."],
  ["impact testing", "I photographed fractures after impact testing."],
  ["user interviews", "I scheduled user interviews for the library kiosk."],
  [
    "sample preparation",
    "I logged sample preparation steps for oxidation testing.",
  ],
  ["water quality", "I measured conductivity during water quality sampling."],
  ["manual assembly", "I documented manual assembly for a clamp prototype."],
  ["front desk", "I revised the front desk checklist at a community center."],
  [
    "version control",
    "I taught a version control lab for first-year students.",
  ],
  [
    "data visualization",
    "I built a data visualization for stormwater records.",
  ],
  ["laser cutting", "I adjusted laser cutting settings for acrylic signs."],
  ["machine vision", "I labeled test images for a machine vision model."],
  [
    "equipment calibration",
    "I recorded equipment calibration before each trial.",
  ],
  ["public outreach", "I designed the public outreach flyers for a museum."],
  [
    "inventory tracking",
    "I reconciled inventory tracking records for a pantry.",
  ],
] as const;

it("finds the labeled eligible evidence in the first five results", () => {
  const time = "2026-12-03T00:00:00.000Z";
  const ownerId = crypto.randomUUID();
  const facts: Fact[] = corpus.map(([topic, answer]) => ({
    ownerId,
    id: crypto.randomUUID(),
    schemaVersion: 1,
    revision: 1,
    createdAt: time,
    updatedAt: time,
    canonicalKey: topic,
    state: "confirmed",
    value: { kind: "text", value: answer },
    scope: { kind: "global" },
    sourceSpanIds: [],
    sensitivity: "ordinary",
    sharingConsent: false,
    confirmationId: crypto.randomUUID(),
  }));
  const memory: Memory = {
    ownerId,
    schemaVersion: 1,
    revision: 1,
    facts,
    documents: [],
    spans: [],
  };
  const hits = corpus.filter(([topic], index) => {
    const { packet } = prepareDraft(
      memory,
      {},
      { fieldId: "field", label: "Describe your experience with " + topic },
      { assistanceAllowed: true, canonicalKey: topic, sharing: "local" },
    );
    return packet.evidence
      .slice(0, 5)
      .some((item) => item.factId === facts[index].id);
  });
  expect(hits).toHaveLength(20);
});
