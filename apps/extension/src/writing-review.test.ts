import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { validateDraft, type DraftPacket } from "@application-agent/agent-core";
import type { Memory } from "@application-agent/memory";
import { WritingRevision } from "./writing-review";

const memory: Memory = {
  schemaVersion: 1,
  ownerId: "65c6609f-0f2d-4a74-a558-00fe0a6d2ca1",
  revision: 1,
  documents: [],
  spans: [],
  facts: [],
};
const packet: DraftPacket = {
  schemaVersion: 1,
  field: { fieldId: "reflection", label: "Describe your project" },
  evidence: [
    {
      factId: "9355bd06-faab-4a68-a924-25434f18fae2",
      factRevision: 3,
      spanIds: [],
      quote: "I logged sensor readings.",
    },
    {
      factId: "882c7c89-ae8e-4d89-9cb7-f1234d35d838",
      factRevision: 1,
      spanIds: [],
      quote: "I checked 🧪 samples.",
    },
  ],
};
const selected = [...packet.evidence].reverse();
const exactText = selected.map(({ quote }) => quote).join("\n\n");
const draft = {
  packet,
  ownerId: memory.ownerId,
  memoryRevision: memory.revision,
};

function render(limits: NonNullable<Parameters<typeof validateDraft>[3]>) {
  return renderToStaticMarkup(
    createElement(WritingRevision, {
      packet,
      initial: selected,
      limits,
      validatePreview(revision) {
        validateDraft(JSON.stringify(revision), draft, memory, limits);
      },
      onEdit: vi.fn(),
      onReview: vi.fn(),
    }),
  );
}

const reviewButton = /<button[^>]*>Validate revision and review exact text/;

it("shows the exact selected order and counts the same text as validation", () => {
  const html = render({ words: 7, characters: exactText.length });
  expect(html).toContain(exactText);
  expect(html).toContain("7 of 7 words");
  expect(html).toContain(
    `${exactText.length} of ${exactText.length} characters`,
  );
  expect(html.match(reviewButton)?.[0]).not.toContain("disabled");
});

it.each([{ words: 6 }, { characters: exactText.length - 1 }])(
  "blocks review when the validator rejects limits %j",
  (limits) => {
    const html = render(limits);
    expect(html).toContain("Draft exceeds the field limit.");
    expect(html.match(reviewButton)?.[0]).toContain("disabled");
  },
);
