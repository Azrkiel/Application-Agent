import JSZip from "jszip";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import {
  approveResumeReview,
  buildResumeReview,
  parseRequirements,
  renderResume,
  type ResumeEvidence,
  type ResumeReviewInput,
} from "./index";

const led =
  "I maintained Python data pipelines in 2024; the team cut latency by 12%.";
const adjacent = "I built latency dashboards for data pipelines.";
const candidate = "Kubernetes deployment";
const preferred = "Rust programming";
const required = "Cloud security auditing";
const posting = [
  "Responsibilities:",
  "Employer operates a hosted service.",
  "Preferred skills:",
  `- ${preferred}`,
  "Required qualifications:",
  `- ${led}`,
  `- ${candidate}`,
  `- ${required}`,
  "- Data pipeline latency monitoring",
].join("\n");

function evidence(
  claim: string,
  index: number,
  state: ResumeEvidence["state"] = "confirmed",
): ResumeEvidence {
  return {
    claim,
    quote: claim,
    state,
    factId: `fact-${index}`,
    factRevision: 2,
    spanId: `span-${index}`,
    sourceId: "source-1",
    sourceRevision: 3,
  };
}

function fixture(): ResumeReviewInput {
  return {
    posting,
    evidence: [
      evidence(led, 1),
      evidence(adjacent, 2),
      evidence(candidate, 3, "candidate"),
      evidence(preferred, 4, "candidate"),
      {
        ...evidence(required, 5),
        quote: "I observed somebody perform an audit.",
      },
    ],
    resume: {
      name: "Fixture Applicant",
      sections: [
        {
          heading: "Experience",
          entries: [
            { id: "title", kind: "text", text: "Data Engineer | 2024" },
            { id: "pipelines", kind: "bullet", text: `- ${led}` },
            { id: "unrelated", kind: "bullet", text: "Created UI icons." },
          ],
        },
      ],
    },
    stories: [
      {
        action: evidence(led, 1),
        situation: {
          ...evidence(required, 5),
          quote: "I observed somebody perform an audit.",
        },
        result: evidence(candidate, 3, "candidate"),
        metric: {
          factId: "fact-6",
          factRevision: 1,
          quote: "12%",
          confirmationId: "confirmation-6",
        },
      },
    ],
  };
}

function skipCandidates(input: ResumeReviewInput): ResumeReviewInput {
  return {
    ...input,
    skippedRequirementIds: parseRequirements(input.posting)
      .filter((need) => [candidate, preferred].includes(need.excerpt))
      .map((need) => need.id),
  };
}

describe("AA-060–063 résumé review", () => {
  it("ranks literal required excerpts above preferred and ignores unrelated posting text", () => {
    const parsed = parseRequirements(posting);
    expect(parsed.map((item) => item.excerpt)).toEqual([
      led,
      candidate,
      required,
      "Data pipeline latency monitoring",
      preferred,
    ]);
    for (const item of parsed) {
      expect(
        posting.slice(item.offset, item.offset + item.excerpt.length),
      ).toBe(item.excerpt);
    }
  });

  it("asks about one candidate in rank order and allows explicit skips without verifying them", async () => {
    const review = buildResumeReview(fixture());
    expect(review.roleFit.map((item) => item.status)).toEqual([
      "verified",
      "confirm",
      "no evidence",
      "interview-prep evidence",
      "confirm",
    ]);
    expect(review.nextQuestion?.text).toContain(candidate);
    expect(review.nextQuestion?.text).not.toContain(preferred);
    await expect(approveResumeReview(review)).rejects.toThrow("pending");
    await expect(renderResume(review, "", "docx")).rejects.toThrow("pending");
    const afterFirst = buildResumeReview({
      ...fixture(),
      skippedRequirementIds: [review.nextQuestion!.requirementId],
    });
    expect(afterFirst.nextQuestion?.text).toContain(preferred);
    expect(
      afterFirst.roleFit.find((item) => item.requirement.excerpt === candidate)
        ?.status,
    ).toBe("no evidence");
    const ready = buildResumeReview(skipCandidates(fixture()));
    expect(ready.nextQuestion).toBeNull();
    expect(ready.blocked).toBe(false);
  });

  it("does not promote lexical overlap or an irrelevant quote and preserves dates, metrics, team attribution and original bullets", () => {
    const input = skipCandidates(fixture());
    const original = structuredClone(input.resume);
    const review = buildResumeReview(input);
    expect(input.resume).toEqual(original);
    expect(review.changes).toMatchObject([
      {
        original: `- ${led}`,
        rewritten:
          "Maintained Python data pipelines in 2024; the team cut latency by 12%.",
        evidence: [
          { factId: "fact-1", factRevision: 2, spanId: "span-1", quote: led },
        ],
      },
    ]);
    expect(review.unchanged.map((entry) => entry.text)).toEqual([
      "Created UI icons.",
    ]);
    expect(review.interview.strengths).toHaveLength(1);
    expect(review.interview.gaps).toHaveLength(2);
    expect(review.interview.stories).toMatchObject([
      {
        parts: { action: { factId: "fact-1" } },
        missing: ["situation", "task", "result", "role"],
      },
    ]);
    expect(review.atsText).not.toMatch(
      /Cloud security|Kubernetes|Role-Fit|fact-1|Rust/u,
    );
    expect(
      review.reviewLines
        .filter((line) => line.kind === "heading")
        .map((line) => line.text),
    ).toEqual([
      "Tailored Resume",
      "Experience",
      "Keep Unchanged",
      "Role-Fit Map",
      "Interview Readiness Pack",
      "Final Accuracy Check",
    ]);
    expect(review.reviewText).toContain("Story 1 · Incomplete");
    expect(review.reviewText).toContain(
      "metric: “12%” (fact fact-6 v1, applicant confirmation confirmation-6)",
    );
    expect(review.reviewText).toContain("role: Missing");
  });

  it("caps selected stories at three and marks completion from all required parts", () => {
    const confirmation = {
      factId: "fact-7",
      factRevision: 2,
      quote: "Fixture story detail",
      confirmationId: "confirmation-7",
    };
    const input = skipCandidates(fixture());
    const review = buildResumeReview({
      ...input,
      stories: [
        {
          situation: confirmation,
          task: confirmation,
          action: confirmation,
          result: confirmation,
          role: confirmation,
        },
        {},
        {},
        { action: { ...confirmation, quote: "Fourth story" } },
      ],
    });
    expect(
      review.interview.stories.map((story) => story.missing.length),
    ).toEqual([0, 5, 5]);
    expect(review.reviewText).not.toMatch(/Story 1 · Incomplete|Fourth story/);
    expect(review.reviewText).toContain("Story 2 · Incomplete");
  });

  it("keeps each selected bullet under its original role and reports moves separately from wording edits", () => {
    const input = skipCandidates(fixture());
    input.resume = {
      name: "Fixture Applicant",
      sections: [
        {
          heading: "Experience",
          entries: [
            { id: "role-1", text: "Data Engineer | 2024", kind: "text" },
            { id: "adjacent", text: adjacent, kind: "bullet" },
            { id: "led", text: led, kind: "bullet" },
            { id: "role-2", text: "Designer | 2022", kind: "text" },
            { id: "icons", text: "Created UI icons.", kind: "bullet" },
          ],
        },
      ],
    };
    const review = buildResumeReview(input);
    expect(
      review.changes.map(({ entryId, from, to }) => [entryId, from, to]),
    ).toEqual([
      ["led", 3, 2],
      ["adjacent", 2, 3],
    ]);
    expect(review.atsLines.map((line) => line.text)).toEqual([
      "Fixture Applicant",
      "Experience",
      "Data Engineer | 2024",
      "Maintained Python data pipelines in 2024; the team cut latency by 12%.",
      "Built latency dashboards for data pipelines.",
      "Designer | 2022",
      "Created UI icons.",
    ]);
  });
});

async function pdfText(bytes: Uint8Array) {
  const task = getDocument({ data: bytes, useSystemFonts: true });
  try {
    const pdf = await task.promise;
    const text: string[] = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      text.push(
        ...content.items.flatMap((item) => ("str" in item ? [item.str] : [])),
      );
    }
    return { text: text.join(" "), pages: pdf.numPages };
  } finally {
    await task.destroy();
  }
}

async function docxText(bytes: Uint8Array) {
  const archive = await JSZip.loadAsync(bytes);
  const xml = await archive.file("word/document.xml")!.async("string");
  expect(xml).not.toContain("<w:tbl>");
  return [...xml.matchAll(/<w:t(?:\s+[^>]*)?>(.*?)<\/w:t>/gu)]
    .map((match) =>
      match[1]
        .replace(/&quot;/gu, '"')
        .replace(/&apos;/gu, "'")
        .replace(/&lt;/gu, "<")
        .replace(/&gt;/gu, ">")
        .replace(/&amp;/gu, "&"),
    )
    .join("\n");
}

const normalizeWhitespace = (value: string) =>
  value.replace(/\s+/gu, " ").trim();

describe("AA-064 approved document export", () => {
  it("extracts selectable PDF text and DOCX approved preview for both artifacts, including PDF page wrapping", async () => {
    const input = skipCandidates(fixture());
    const review = buildResumeReview({
      ...input,
      resume: {
        name: "Mélanie Fixture",
        sections: [
          ...input.resume.sections,
          {
            heading: "Projects",
            entries: Array.from({ length: 55 }, (_, index) => ({
              id: `project-${index}`,
              kind: "text",
              text: `Fixture project ${index}: document XML < and & characters, preserve line wrap and page order.`,
            })),
          },
        ],
      },
    });
    const approved = await approveResumeReview(review);
    for (const artifact of ["ats", "review"] as const) {
      const [pdf, docx] = await Promise.all([
        renderResume(review, approved, "pdf", artifact),
        renderResume(review, approved, "docx", artifact),
      ]);
      const preview = artifact === "ats" ? review.atsText : review.reviewText;
      expect(pdf.version).toBe(1);
      expect(pdf.fileName).toContain(`-v1-${approved.slice(0, 12)}.pdf`);
      expect(docx.approvedHash).toBe(approved);
      const pdfExtraction = await pdfText(pdf.bytes);
      expect(pdfExtraction.pages).toBeGreaterThan(1);
      expect(normalizeWhitespace(pdfExtraction.text)).toBe(
        normalizeWhitespace(preview),
      );
      expect(await docxText(docx.bytes)).toBe(preview);
    }
  }, 20_000);

  it("rejects stale approvals and inconsistent previews", async () => {
    const input = skipCandidates(fixture());
    const review = buildResumeReview(input);
    const approved = await approveResumeReview(review);
    const updated = buildResumeReview({
      ...input,
      resume: { ...input.resume, name: "Updated Fixture" },
    });
    await expect(renderResume(updated, approved, "pdf")).rejects.toThrow(
      "changed after approval",
    );
    review.atsLines[0].text = "Edited without preview";
    await expect(renderResume(review, approved, "pdf")).rejects.toThrow(
      "does not match the review preview",
    );
  });

  it("preserves Unicode in DOCX while declining unsupported PDF glyphs", async () => {
    const input = skipCandidates(fixture());
    const review = buildResumeReview({
      ...input,
      resume: { ...input.resume, name: "山田 Fixture" },
    });
    const approved = await approveResumeReview(review);
    await expect(renderResume(review, approved, "pdf")).rejects.toThrow(
      "cannot represent",
    );
    const docx = await renderResume(review, approved, "docx");
    expect(await docxText(docx.bytes)).toBe(review.atsText);
  });
});
