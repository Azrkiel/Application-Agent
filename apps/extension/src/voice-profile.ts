const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const words = new Intl.Segmenter("en", { granularity: "word" });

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
