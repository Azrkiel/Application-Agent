const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const words = new Intl.Segmenter("en", { granularity: "word" });

export const STYLE_NOTES_LIMIT = 500;

export function observeVoice(excerpt: string) {
  const sentenceLengths = [...sentences.segment(excerpt)]
    .map(
      ({ segment }) =>
        [...words.segment(segment)].filter(({ isWordLike }) => isWordLike)
          .length,
    )
    .filter(Boolean);
  return {
    sentenceCount: sentenceLengths.length,
    shortestSentence: sentenceLengths.length ? Math.min(...sentenceLengths) : 0,
    longestSentence: sentenceLengths.length ? Math.max(...sentenceLengths) : 0,
    averageSentence: sentenceLengths.length
      ? Math.round(
          sentenceLengths.reduce((total, length) => total + length, 0) /
            sentenceLengths.length,
        )
      : 0,
    paragraphCount: excerpt
      .trim()
      .split(/\r?\n\s*\r?\n/u)
      .filter(Boolean).length,
    punctuation: [...excerpt.matchAll(/[;:—!?]/gu)]
      .map(([symbol]) => symbol)
      .join(""),
  };
}

export function formatStyleReview(
  observations: ReturnType<typeof observeVoice> | undefined,
  notes: string,
) {
  const applicantCorrections = notes.trim().slice(0, STYLE_NOTES_LIMIT);
  if (!observations && !applicantCorrections) return undefined;
  return JSON.stringify({
    observations,
    applicantCorrections: applicantCorrections || undefined,
  });
}
