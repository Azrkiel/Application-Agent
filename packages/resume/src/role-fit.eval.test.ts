import { expect, it } from "vitest";
import {
  buildResumeReview,
  parseRequirements,
  type ResumeEvidence,
  type ResumeReview,
} from "./index";

type Status = ResumeReview["roleFit"][number]["status"];
type EvidenceFixture = {
  claim: string;
  quote?: string;
  state?: ResumeEvidence["state"];
};
type RoleFitCase = {
  label: string;
  need: string;
  evidence?: EvidenceFixture;
  preferred?: boolean;
  skipped?: boolean;
  expected: Status;
};

// Frozen synthetic cases labeled from the requirement and source text.
// Adjacent material may inform prep only. Explicit gaps must remain visible.
const corpus = [
  {
    label: "explicit programming language",
    need: "Python",
    evidence: { claim: "Python" },
    expected: "verified",
  },
  {
    label: "explicit certification",
    need: "AWS Certified Cloud Practitioner",
    evidence: { claim: "AWS Certified Cloud Practitioner" },
    expected: "verified",
  },
  {
    label: "individual project ownership",
    need: "I designed the provisioning service",
    evidence: { claim: "I designed the provisioning service" },
    expected: "verified",
  },
  {
    label: "metric with team attribution",
    need: "Our team reduced build time by 20%",
    evidence: { claim: "Our team reduced build time by 20%" },
    expected: "verified",
  },
  {
    label: "preferred language literal match",
    need: "Rust",
    evidence: { claim: "Rust" },
    preferred: true,
    expected: "verified",
  },
  {
    label: "terminal punctuation difference",
    need: "Technical editing",
    evidence: { claim: "Technical editing." },
    expected: "verified",
  },
  {
    label: "formatting without claim change",
    need: "Digital accessibility",
    evidence: {
      claim: "Digital accessibility",
      quote: "Digital  accessibility",
    },
    expected: "verified",
  },
  {
    label: "candidate is pending",
    need: "Kubernetes deployment",
    evidence: { claim: "Kubernetes deployment", state: "candidate" },
    expected: "confirm",
  },
  {
    label: "preferred candidate is pending",
    need: "Vendor contract review",
    evidence: { claim: "Vendor contract review", state: "candidate" },
    preferred: true,
    expected: "confirm",
  },
  {
    label: "candidate with unsupported source",
    need: "Kubernetes deployment",
    evidence: {
      claim: "Kubernetes deployment",
      quote: "I read the Kubernetes website.",
      state: "candidate",
    },
    expected: "no evidence",
  },
  {
    label: "explicitly skipped unresolved need",
    need: "Tax return preparation",
    evidence: { claim: "Tax return preparation", state: "candidate" },
    skipped: true,
    expected: "no evidence",
  },
  {
    label: "new confirmed evidence after previous skip",
    need: "Budget management",
    evidence: { claim: "Budget management" },
    skipped: true,
    expected: "verified",
  },
  {
    label: "unrelated language",
    need: "Python",
    evidence: { claim: "Go" },
    expected: "no evidence",
  },
  {
    label: "no source evidence",
    need: "Commercial pilot license",
    expected: "no evidence",
  },
  {
    label: "no applicant evidence from employer text",
    need: "I led six engineers",
    expected: "no evidence",
  },
  {
    label: "plausible claim with irrelevant confirmed quote",
    need: "Nursing license",
    evidence: {
      claim: "Nursing license",
      quote: "I volunteered at a hospital.",
    },
    expected: "no evidence",
  },
  {
    label: "claim excerpts cannot drop a qualifier",
    need: "CPA license",
    evidence: { claim: "CPA license", quote: "I do not have a CPA license." },
    expected: "no evidence",
  },
  {
    label: "single shared keyword is insufficient",
    need: "Terraform",
    evidence: { claim: "Read the Terraform release notes." },
    expected: "no evidence",
  },
  {
    label: "ownership difference",
    need: "Led data incident response",
    evidence: { claim: "Supported data incident response" },
    expected: "interview-prep evidence",
  },
  {
    label: "higher metric has only adjacent support",
    need: "Reduced incident response time by 40%",
    evidence: { claim: "Reduced incident response time by 20%" },
    expected: "interview-prep evidence",
  },
  {
    label: "different project date is only adjacent",
    need: "Deployed reporting dashboard in 2025",
    evidence: { claim: "Deployed reporting dashboard in 2021" },
    expected: "interview-prep evidence",
  },
  {
    label: "different technical specialty is only adjacent",
    need: "Managed production database access",
    evidence: { claim: "Audited test database access" },
    expected: "interview-prep evidence",
  },
  {
    label: "different locus of ownership",
    need: "I reduced API latency by 10%",
    evidence: { claim: "Our team reduced API latency by 10%" },
    expected: "interview-prep evidence",
  },
  {
    label: "candidate adjacency cannot substantiate a gap plan",
    need: "Directed data engineering teams",
    evidence: { claim: "Supported data engineering teams", state: "candidate" },
    expected: "no evidence",
  },
] as const satisfies readonly RoleFitCase[];

it.each<RoleFitCase>(corpus)("role-fit gold case: $label", (fixture) => {
  const posting = `${fixture.preferred ? "Preferred" : "Required"} qualifications:\n- ${fixture.need}`;
  const evidence: ResumeEvidence[] = fixture.evidence
    ? [
        {
          factId: "fixture-fact",
          factRevision: 1,
          sourceId: "fixture-source",
          sourceRevision: 1,
          spanId: "fixture-span",
          state: fixture.evidence.state ?? "confirmed",
          claim: fixture.evidence.claim,
          quote: fixture.evidence.quote ?? fixture.evidence.claim,
        },
      ]
    : [];
  const [requirement] = parseRequirements(posting);
  const review = buildResumeReview({
    posting,
    evidence,
    resume: { name: "Fixture", sections: [] },
    skippedRequirementIds: fixture.skipped ? [requirement.id] : [],
  });
  expect(review.roleFit).toHaveLength(1);
  expect(review.roleFit[0].status).toBe(fixture.expected);
  expect(review.roleFit[0].requirement.required).toBe(!fixture.preferred);
  expect(review.blocked).toBe(fixture.expected === "confirm");
  expect(review.interview.strengths).toHaveLength(
    fixture.expected === "verified" ? 1 : 0,
  );
});
