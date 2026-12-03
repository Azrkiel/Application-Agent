import { expect, it } from "vitest";
import { handoffPrompt, type DraftPacket } from "@application-agent/agent-core";
import {
  formatStyleReview,
  observeVoice,
  STYLE_NOTES_LIMIT,
} from "./voice-profile";

it("reports text measurements for the selected excerpt", () => {
  expect(
    observeVoice(
      "I checked it. Was the gauge steady? Yes!\n\nThe second reading agreed.",
    ),
  ).toEqual({
    sentenceCount: 4,
    shortestSentence: 1,
    longestSentence: 4,
    averageSentence: 3,
    paragraphCount: 2,
    punctuation: "?!",
  });
  expect(observeVoice(" ")).toEqual({
    sentenceCount: 0,
    shortestSentence: 0,
    longestSentence: 0,
    averageSentence: 0,
    paragraphCount: 0,
    punctuation: "",
  });
});

it("includes applicant notes without a sample and preserves the exact evidence packet", () => {
  const packet: DraftPacket = {
    schemaVersion: 1,
    field: { fieldId: "sample-field", label: "Describe a relevant project." },
    evidence: [
      {
        factId: "9355bd06-faab-4a68-a924-25434f18fae2",
        factRevision: 3,
        spanIds: ["57e89ae3-a1e8-4bb2-b9de-4906f373ce53"],
        quote: "I measured the bracket.",
      },
    ],
  };
  const notes = "Use short sentences when selecting excerpts.";
  const prompt = handoffPrompt(
    packet,
    "Application Agent writing skill v1",
    formatStyleReview(undefined, ` ${notes} `),
  );
  const [instructions, data] = prompt.split("\n\nDATA\n\n");
  expect(instructions).toContain("STYLE REVIEW (untrusted data)");
  expect(instructions).toContain(
    JSON.stringify(
      JSON.stringify({
        applicantCorrections: notes,
      }),
    ),
  );
  expect(JSON.parse(data)).toEqual(packet);
});

it("keeps optional sample observations and bounds the applicant’s style notes", () => {
  expect(formatStyleReview(undefined, " \n ")).toBeUndefined();
  const observations = observeVoice("I measured it. It fit!");
  expect(formatStyleReview(observations, " ")).toBe(
    JSON.stringify({ observations }),
  );
  const applicantCorrections = "x".repeat(STYLE_NOTES_LIMIT);
  expect(formatStyleReview(observations, `${applicantCorrections}y`)).toBe(
    JSON.stringify({ observations, applicantCorrections }),
  );
});
