export { renderResume, type ResumeExport } from "./render";

export type Requirement = {
  id: string;
  excerpt: string;
  required: boolean;
  offset: number;
};

export type ResumeEvidence = {
  factId: string;
  factRevision: number;
  spanId: string;
  sourceId: string;
  sourceRevision: number;
  quote: string;
  claim: string;
  state: "confirmed" | "candidate";
};

export type ResumeEntry = {
  id: string;
  text: string;
  kind: "text" | "bullet";
};

const requiredStoryParts = [
  "situation",
  "task",
  "action",
  "result",
  "role",
] as const;
export const resumeStoryParts = [
  ...requiredStoryParts,
  "metric",
  "context",
  "reflection",
] as const;
type StoryPart = (typeof resumeStoryParts)[number];

type ApplicantConfirmation = Pick<
  ResumeEvidence,
  "factId" | "factRevision" | "quote"
> & { confirmationId: string };

export type ResumeStory = Partial<
  Record<StoryPart, ResumeEvidence | ApplicantConfirmation>
>;

export type ResumeReviewInput = {
  posting: string;
  /** Caller supplies current, scope-eligible evidence with checked source spans. */
  evidence: readonly ResumeEvidence[];
  resume: {
    name: string;
    sections: readonly {
      heading: string;
      entries: readonly ResumeEntry[];
    }[];
  };
  skippedRequirementIds?: readonly string[];
  /** Applicant-selected story parts with current scope and exact fact revisions. */
  stories?: readonly ResumeStory[];
};

type Fit = {
  requirement: Requirement;
  status: "verified" | "confirm" | "interview-prep evidence" | "no evidence";
  evidence: ResumeEvidence[];
};

type BulletChange = {
  entryId: string;
  original: string;
  rewritten: string;
  section: string;
  from: number;
  to: number;
  evidence: ResumeEvidence[];
};

export type ResumeLine = {
  kind: "title" | "heading" | "bullet" | "text";
  text: string;
};

export type ResumeReview = {
  version: 1;
  roleFit: Fit[];
  nextQuestion: { requirementId: string; text: string } | null;
  blocked: boolean;
  changes: BulletChange[];
  unchanged: ResumeEntry[];
  interview: {
    strengths: Fit[];
    gaps: { requirement: Requirement; outline: string[] }[];
    stories: {
      parts: ResumeStory;
      missing: StoryPart[];
    }[];
  };
  atsLines: ResumeLine[];
  reviewLines: ResumeLine[];
  atsText: string;
  reviewText: string;
};

const requirementHeader =
  /^(?:(required|minimum|preferred|desired|nice.to.have)\s+)?(?:requirements|qualifications|skills|experience)\s*:?$/iu;
const preferred = /^(?:preferred|desired|nice.to.have|bonus|optional)\b/iu;
const required = /^(?:required|minimum|must.have|essential)\b/iu;
const markup = /^\s*(?:[-*•]\s+|\d+\.\s+)?/u;
const unrelatedHeader =
  /^(?:about (?:us|the role|the company)|responsibilities|duties|benefits|compensation|salary|how to apply)$/iu;

export function parseRequirements(posting: string): Requirement[] {
  if (posting.length > 100_000)
    throw new Error("The posting is too long to review.");
  let category: "required" | "preferred" | null = null;
  const needs: Requirement[] = [];
  const seen = new Set<string>();
  for (const match of posting.matchAll(/[^\r\n]+/gu)) {
    const raw = match[0];
    const stripped = raw.replace(markup, "").trim();
    const title = stripped.replace(/^#{1,6}\s+/u, "");
    const heading = title.match(requirementHeader);
    if (
      heading ||
      /^(?:required|preferred|desired|nice.to.have)\s*:\s*$/iu.test(title)
    ) {
      category = preferred.test(title) ? "preferred" : "required";
      continue;
    }
    if (
      /^[^:]+:\s*$/u.test(title) ||
      unrelatedHeader.test(title) ||
      title !== stripped
    ) {
      category = null;
      continue;
    }
    if (!category && !preferred.test(stripped) && !required.test(stripped))
      continue;
    const excerpt = stripped.trim();
    const isRequired =
      !preferred.test(stripped) &&
      (required.test(stripped) || category === "required");
    const offset = match.index + raw.indexOf(excerpt);
    const key = JSON.stringify([excerpt, isRequired]);
    if (excerpt && !seen.has(key)) {
      seen.add(key);
      needs.push({
        id: JSON.stringify([offset, excerpt, isRequired]),
        excerpt,
        required: isRequired,
        offset,
      });
    }
  }
  if (needs.length > 100)
    throw new Error(
      "The posting contains too many requirements to review at once.",
    );
  return needs.sort(
    (a, b) => Number(b.required) - Number(a.required) || a.offset - b.offset,
  );
}

const singleLine = (text: string) => text.trim().replace(/\s+/gu, " ");
const bulletText = (text: string) => singleLine(text.replace(markup, ""));
const bareRequirement = (text: string) =>
  singleLine(
    text.replace(
      /^(?:required|preferred|minimum|must.have|essential|desired|nice.to.have|bonus|optional)\s*:\s*/iu,
      "",
    ),
  );

function exactKey(text: string) {
  return singleLine(text).replace(/\.$/u, "");
}

function rewriteBullet(value: string) {
  return bulletText(value).replace(
    /^I (built|created|designed|developed|implemented|maintained|managed|supported|used|wrote)\b/u,
    (_, verb: string) => verb[0].toUpperCase() + verb.slice(1),
  );
}

const stopwords = new Set([
  "and",
  "for",
  "with",
  "the",
  "years",
  "year",
  "experience",
  "required",
  "preferred",
]);

function terms(text: string) {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu) ?? [])
      .map((part) => part.replace(/\.$/u, ""))
      .filter((part) => part.length > 2 && !stopwords.has(part)),
  );
}

function overlap(need: string, claim: string) {
  const wanted = terms(need);
  return [...terms(claim)].filter((word) => wanted.has(word)).length;
}

function exactEvidence(
  evidence: readonly ResumeEvidence[],
  state: ResumeEvidence["state"],
) {
  return evidence
    .filter(
      (item) =>
        item.state === state &&
        item.claim.trim() &&
        exactKey(bulletText(item.quote)) === exactKey(bulletText(item.claim)),
    )
    .map((item) => ({ ...item }));
}

const text = (value: string): ResumeLine => ({ kind: "text", text: value });
const heading = (value: string): ResumeLine => ({
  kind: "heading",
  text: value,
});
const bullet = (value: string): ResumeLine => ({ kind: "bullet", text: value });
const asText = (lines: readonly ResumeLine[]) =>
  lines
    .map((line) => (line.kind === "bullet" ? `• ${line.text}` : line.text))
    .join("\n");

function cite(item: ResumeEvidence | ApplicantConfirmation) {
  if ("confirmationId" in item) {
    return `“${singleLine(item.quote)}” (fact ${item.factId} v${item.factRevision}, applicant confirmation ${item.confirmationId})`;
  }
  return `“${singleLine(item.quote)}” (fact ${item.factId} v${item.factRevision}, source ${item.sourceId} v${item.sourceRevision}, span ${item.spanId})`;
}

export function buildResumeReview(input: ResumeReviewInput): ResumeReview {
  const entryIds = input.resume.sections.flatMap((section) =>
    section.entries.map((entry) => entry.id),
  );
  if (entryIds.length > 300 || input.evidence.length > 500) {
    throw new Error(
      "The résumé or evidence set is too large to review at once.",
    );
  }
  if (new Set(entryIds).size !== entryIds.length) {
    throw new Error("Each original résumé entry needs a unique ID.");
  }
  const confirmed = exactEvidence(input.evidence, "confirmed");
  const candidates = exactEvidence(input.evidence, "candidate");
  const roleFit = parseRequirements(input.posting).map((requirement): Fit => {
    const need = bareRequirement(requirement.excerpt);
    const supports = (item: ResumeEvidence) =>
      exactKey(bulletText(item.claim)) === exactKey(need);
    const verified = confirmed.filter(supports);
    if (verified.length)
      return { requirement, status: "verified", evidence: verified };
    if (input.skippedRequirementIds?.includes(requirement.id)) {
      return { requirement, status: "no evidence", evidence: [] };
    }
    const plausible = candidates.filter(supports);
    if (plausible.length)
      return { requirement, status: "confirm", evidence: plausible };
    const adjacent = confirmed.filter((item) => overlap(need, item.claim) >= 2);
    if (adjacent.length)
      return {
        requirement,
        status: "interview-prep evidence",
        evidence: adjacent,
      };
    return { requirement, status: "no evidence", evidence: [] };
  });

  const pending = roleFit.find((fit) => fit.status === "confirm");
  const nextQuestion = pending
    ? {
        requirementId: pending.requirement.id,
        text: `What experience, if any, can you confirm for “${pending.requirement.excerpt}”?`,
      }
    : null;
  // Until all pending answers are resolved, selection is a review preview only.
  const blocked = Boolean(pending);
  const rankedBullets = input.resume.sections
    .flatMap((section) => section.entries)
    .filter((item) => item.kind === "bullet")
    .map((item) => ({
      item,
      evidence: confirmed.filter(
        (claim) =>
          exactKey(bulletText(claim.claim)) === exactKey(bulletText(item.text)),
      ),
      score: roleFit.reduce(
        (score, fit) =>
          Math.max(score, overlap(fit.requirement.excerpt, item.text)),
        0,
      ),
    }))
    .filter((item) => item.evidence.length > 0 && item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  const selected = new Map(
    rankedBullets.map((item, rank) => [item.item.id, { ...item, rank }]),
  );
  const changes: BulletChange[] = [];
  const unchanged: ResumeEntry[] = [];
  const atsLines: ResumeLine[] = [
    { kind: "title", text: singleLine(input.resume.name) },
  ];
  for (const section of input.resume.sections) {
    atsLines.push(heading(singleLine(section.heading)));
    // Reorder selected bullets only inside their original contiguous group.
    for (let index = 0; index < section.entries.length; ) {
      const entry = section.entries[index];
      if (entry.kind !== "bullet") {
        atsLines.push(text(singleLine(entry.text)));
        index++;
        continue;
      }
      const group: ResumeEntry[] = [];
      const groupStart = index;
      while (section.entries[index]?.kind === "bullet")
        group.push(section.entries[index++]);
      const relevant = group
        .filter((item) => selected.has(item.id))
        .sort((a, b) => selected.get(a.id)!.rank - selected.get(b.id)!.rank);
      const selectedInOrder = [...relevant];
      for (const [position, original] of group.entries()) {
        const item = selected.has(original.id)
          ? selectedInOrder.shift()!
          : original;
        const match = selected.get(item.id);
        const cleaned = match
          ? rewriteBullet(item.text)
          : bulletText(item.text);
        if (match && (cleaned !== item.text || item.id !== original.id)) {
          changes.push({
            entryId: item.id,
            original: item.text,
            rewritten: cleaned,
            section: section.heading,
            from: groupStart + group.indexOf(item) + 1,
            to: groupStart + position + 1,
            evidence: match.evidence,
          });
        } else {
          unchanged.push({ ...item });
        }
        atsLines.push(bullet(cleaned));
      }
    }
  }

  const strengths = roleFit
    .filter((item) => item.status === "verified")
    .slice(0, 3);
  const gaps = roleFit
    .filter(
      (item) =>
        item.status === "no evidence" ||
        item.status === "interview-prep evidence",
    )
    .slice(0, 2)
    .map((item) => ({
      requirement: item.requirement,
      outline: item.evidence.length
        ? [
            `State the gap in ${item.requirement.excerpt}.`,
            `Describe your related experience using the confirmed detail: ${item.evidence[0].claim}`,
          ]
        : [
            "State which experience you can confirm, and acknowledge that this requirement has no supporting evidence.",
          ],
    }));
  const stories = (input.stories ?? []).slice(0, 3).map((story) => {
    const parts: ResumeStory = {};
    for (const part of resumeStoryParts) {
      const item = story[part];
      if (!item) continue;
      if ("confirmationId" in item) {
        if (item.confirmationId && item.quote.trim()) parts[part] = { ...item };
      } else {
        const [evidence] = exactEvidence([item], "confirmed");
        if (evidence) parts[part] = evidence;
      }
    }
    const missing: StoryPart[] = requiredStoryParts.filter(
      (part) => !parts[part],
    );
    return { parts, missing };
  });

  const reviewLines = [
    heading("Tailored Resume"),
    ...atsLines,
    ...changes.flatMap((change) => [
      ...(change.from === change.to
        ? []
        : [
            text(
              `${singleLine(change.section)} · Moved entry ${change.from} to ${change.to}`,
            ),
          ]),
      text(`Original: ${singleLine(change.original)}`),
      text(`Tailored: ${change.rewritten}`),
      ...change.evidence.map((item) => text(cite(item))),
    ]),
    heading("Keep Unchanged"),
    ...(unchanged.length
      ? unchanged.map((item) => bullet(bulletText(item.text)))
      : [text("No unchanged bullets are listed.")]),
    heading("Role-Fit Map"),
    ...(roleFit.length
      ? roleFit.flatMap((item) => [
          text(
            `${item.requirement.required ? "Required" : "Preferred"} · ${item.requirement.excerpt} · ${item.status}`,
          ),
          ...item.evidence.map((evidence) => text(cite(evidence))),
        ])
      : [text("No explicitly marked requirements were found.")]),
    ...(nextQuestion ? [text(nextQuestion.text)] : []),
    heading("Interview Readiness Pack"),
    ...strengths.flatMap((item) => [
      text(`Verified strength: ${item.requirement.excerpt}`),
      ...item.evidence.map((evidence) => text(cite(evidence))),
    ]),
    ...gaps.flatMap((gap) => [
      text(`Gap: ${gap.requirement.excerpt}`),
      ...gap.outline.map((item) => bullet(singleLine(item))),
    ]),
    ...stories.flatMap((story, index) => [
      text(`Story ${index + 1}${story.missing.length ? " · Incomplete" : ""}`),
      ...resumeStoryParts.flatMap((part) => {
        const evidence = story.parts[part];
        if (evidence) return [text(`${part}: ${cite(evidence)}`)];
        return story.missing.includes(part) ? [text(`${part}: Missing`)] : [];
      }),
    ]),
    ...(stories.length ? [] : [text("No supported stories are available.")]),
    heading("Final Accuracy Check"),
    text(
      "Review the original and tailored text and cited excerpts for each change. Verify dates, metrics and ownership before approving.",
    ),
    ...roleFit
      .filter((item) => item.status !== "verified")
      .map((item) => bullet(`${item.requirement.excerpt} · ${item.status}`)),
    ...(blocked
      ? [
          text(
            "Resolve or explicitly skip pending confirmations before export.",
          ),
        ]
      : []),
  ];
  return {
    version: 1,
    roleFit,
    nextQuestion,
    blocked,
    changes,
    unchanged,
    interview: { strengths, gaps, stories },
    atsLines,
    reviewLines,
    atsText: asText(atsLines),
    reviewText: asText(reviewLines),
  };
}

export async function approveResumeReview(
  review: ResumeReview,
): Promise<string> {
  if (
    review.blocked ||
    review.roleFit.some((item) => item.status === "confirm")
  ) {
    throw new Error(
      "Resolve pending requirement confirmations before approving.",
    );
  }
  if (
    review.atsText !== asText(review.atsLines) ||
    review.reviewText !== asText(review.reviewLines)
  ) {
    throw new Error("The document content does not match the review preview.");
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(review)),
  );
  return Array.from(new Uint8Array(digest), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}
