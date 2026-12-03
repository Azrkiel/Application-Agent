import { expect, it } from "vitest";
import { observeVoice } from "./voice-profile";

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
