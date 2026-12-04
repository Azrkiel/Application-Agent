import type { Fact } from "@application-agent/contracts";
import { z } from "zod";

export type InterviewTopic =
  | "contact"
  | "education"
  | "employment"
  | "projects"
  | "research"
  | "leadership"
  | "achievements"
  | "skills"
  | "preferences"
  | "availability";

export type InterviewQuestion = {
  id: string;
  topic: InterviewTopic;
  canonicalKey: string;
  prompt: string;
  priority: number;
};

export const onboardingQuestions: readonly InterviewQuestion[] = [
  {
    id: "contact-name",
    topic: "contact",
    canonicalKey: "full name",
    prompt: "What name do you use on applications?",
    priority: 10,
  },
  {
    id: "contact-email",
    topic: "contact",
    canonicalKey: "email",
    prompt: "What email address do you use for applications?",
    priority: 20,
  },
  {
    id: "education",
    topic: "education",
    canonicalKey: "education.degree",
    prompt:
      "What education or qualification, if any, would you like to record?",
    priority: 30,
  },
  {
    id: "employment",
    topic: "employment",
    canonicalKey: "employment.title",
    prompt:
      "What job title, if any, would you like to record from your work history?",
    priority: 40,
  },
  {
    id: "projects",
    topic: "projects",
    canonicalKey: "project.action",
    prompt: "What did you personally do on a project you would like to record?",
    priority: 50,
  },
  {
    id: "research",
    topic: "research",
    canonicalKey: "research.action",
    prompt: "What research work, if any, did you personally do?",
    priority: 60,
  },
  {
    id: "leadership",
    topic: "leadership",
    canonicalKey: "leadership.role",
    prompt: "What leadership role, if any, did you personally hold?",
    priority: 70,
  },
  {
    id: "achievements",
    topic: "achievements",
    canonicalKey: "achievement.result",
    prompt: "What outcome, if any, would you like to record from your work?",
    priority: 80,
  },
  {
    id: "skills",
    topic: "skills",
    canonicalKey: "skill",
    prompt:
      "What skill or technology have you used that you would like to record?",
    priority: 90,
  },
  {
    id: "preferences",
    topic: "preferences",
    canonicalKey: "preference.workLocation",
    prompt: "What work location preference, if any, would you like to record?",
    priority: 100,
  },
  {
    id: "availability",
    topic: "availability",
    canonicalKey: "availability.startDate",
    prompt: "When could you start a new role?",
    priority: 110,
  },
];

export type InterviewDecision =
  | { kind: "skipped" }
  | { kind: "declined" }
  | { kind: "confirmed"; factId: string };

const interviewDecisionMetadata = {
  questionId: z.string().min(1),
  recordedAt: z.iso.datetime({ precision: 3 }),
};
const interviewHistorySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...interviewDecisionMetadata,
    kind: z.enum(["skipped", "declined"]),
  }),
  z.strictObject({
    ...interviewDecisionMetadata,
    kind: z.literal("confirmed"),
    factId: z.uuid(),
    factRevision: z.number().int().positive(),
  }),
]);
export const interviewStateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  ownerId: z.uuid(),
  decisions: z.array(interviewHistorySchema),
});
type InterviewHistory = z.infer<typeof interviewHistorySchema>;
export type InterviewState = z.infer<typeof interviewStateSchema>;

export type InterviewContext = { application?: string; employer?: string };

export function createInterview(ownerId: string): InterviewState {
  return { schemaVersion: 1, ownerId, decisions: [] };
}

function isConfirmed(fact: Fact, ownerId: string) {
  return (
    fact.ownerId === ownerId &&
    fact.state === "confirmed" &&
    !fact.deletedAt &&
    fact.sensitivity === "ordinary"
  );
}

function isCurrent(fact: Fact, timestamp: string) {
  return !fact.validUntil || fact.validUntil > timestamp;
}

function matchesQuestion(
  fact: Fact,
  ownerId: string,
  question: InterviewQuestion,
  context: InterviewContext,
) {
  if (
    !isConfirmed(fact, ownerId) ||
    fact.canonicalKey !== question.canonicalKey
  )
    return false;
  switch (fact.scope.kind) {
    case "global":
      return true;
    case "never":
      return false;
    case "question":
      return fact.scope.id === question.id;
    default:
      return fact.scope.id === context[fact.scope.kind];
  }
}

function currentQuestionFacts(
  facts: readonly Fact[],
  state: InterviewState,
  question: InterviewQuestion,
  now: Date,
  context: InterviewContext,
) {
  const timestamp = now.toISOString();
  return facts.filter(
    (fact) =>
      matchesQuestion(fact, state.ownerId, question, context) &&
      isCurrent(fact, timestamp),
  );
}

function distinctFactValues(facts: readonly Fact[]) {
  return new Set(
    facts.map(({ value, units }) =>
      JSON.stringify(
        value.kind === "date"
          ? [value.kind, value.value.precision, value.value.date, units]
          : [value.kind, value.value, units],
      ),
    ),
  ).size;
}

export function summarizeInterview(
  state: InterviewState,
  questions: readonly InterviewQuestion[],
  facts: readonly Fact[],
  now: Date,
  context: InterviewContext = {},
) {
  const latestDecision = new Map(
    state.decisions.map((decision) => [decision.questionId, decision.kind]),
  );
  const uniqueQuestions = [
    ...new Map(questions.map((question) => [question.id, question])).values(),
  ];
  uniqueQuestions.sort((a, b) => a.priority - b.priority);

  return uniqueQuestions.map((question) => {
    const decision = latestDecision.get(question.id);
    if (decision === "skipped" || decision === "declined")
      return { question, status: decision };

    const values = distinctFactValues(
      currentQuestionFacts(facts, state, question, now, context),
    );
    const status =
      values === 1 ? "confirmed" : values > 1 ? "conflict" : "missing";
    return { question, status } as const;
  });
}

export function nextInterviewQuestion(
  state: InterviewState,
  questions: readonly InterviewQuestion[],
  facts: readonly Fact[],
  now: Date,
  context: InterviewContext = {},
): InterviewQuestion | null {
  return (
    summarizeInterview(state, questions, facts, now, context).find(
      ({ status }) => status === "missing" || status === "conflict",
    )?.question ?? null
  );
}

export function recordInterviewDecision(
  state: InterviewState,
  questions: readonly InterviewQuestion[],
  facts: readonly Fact[],
  now: Date,
  questionId: string,
  decision: InterviewDecision,
  context: InterviewContext = {},
): InterviewState {
  const question = questions.find(({ id }) => id === questionId);
  if (!question) throw new Error("Unknown interview question.");

  const recordedAt = now.toISOString();
  let recorded: InterviewHistory;
  if (decision.kind === "confirmed") {
    const current = currentQuestionFacts(facts, state, question, now, context);
    const fact = current.find(({ id }) => id === decision.factId);
    if (!fact || distinctFactValues(current) !== 1) {
      throw new Error(
        "Confirm a current, unambiguous fact for this question first.",
      );
    }
    const previous = state.decisions.findLast(
      ({ questionId: id }) => id === questionId,
    );
    if (
      previous?.kind === "confirmed" &&
      previous.factId === fact.id &&
      previous.factRevision === fact.revision
    ) {
      return state;
    }
    recorded = {
      kind: "confirmed",
      factId: fact.id,
      factRevision: fact.revision,
      questionId,
      recordedAt,
    };
  } else {
    if (
      nextInterviewQuestion(state, questions, facts, now, context)?.id !==
      questionId
    ) {
      throw new Error("Only the current question can be skipped or declined.");
    }
    recorded = { kind: decision.kind, questionId, recordedAt };
  }

  return {
    ...state,
    decisions: [...state.decisions, recorded],
  };
}

export const storyParts = [
  "situation",
  "task",
  "action",
  "result",
  "role",
  "metric",
  "context",
  "reflection",
] as const;
export type StoryPart = (typeof storyParts)[number];

const storyPrompts: Record<StoryPart, string> = {
  situation: "What was happening at the time?",
  task: "What task or goal were you responsible for?",
  action: "What did you personally do?",
  result: "What outcome, if any, did you observe?",
  role: "What exactly was your role?",
  metric: "What measurement, if any, can you confirm for the outcome?",
  context: "What additional context, if any, would help explain the situation?",
  reflection: "What did you learn from the experience, if anything?",
};

const requiredStoryParts: readonly StoryPart[] = [
  "situation",
  "task",
  "action",
  "result",
  "role",
];
const storyReferenceSchema = z.strictObject({
  factId: z.uuid(),
  revision: z.number().int().positive(),
});
export const storySchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  ownerId: z.uuid(),
  parts: z.partialRecord(z.enum(storyParts), storyReferenceSchema),
});
export type Story = z.infer<typeof storySchema>;

export function createStory(ownerId: string, id: string): Story {
  return { schemaVersion: 1, ownerId, id, parts: {} };
}

function matchesStoryPart(
  story: Story,
  part: StoryPart,
  fact: Fact,
  timestamp: string,
) {
  return (
    isConfirmed(fact, story.ownerId) &&
    isCurrent(fact, timestamp) &&
    fact.entityId === story.id &&
    fact.canonicalKey === `story.${part}` &&
    (part === "metric"
      ? fact.value.kind === "number"
      : fact.value.kind === "text")
  );
}

export function setStoryPart(
  story: Story,
  part: StoryPart,
  fact: Fact,
  now: Date,
): Story {
  if (!matchesStoryPart(story, part, fact, now.toISOString())) {
    throw new Error("Select a current confirmed fact for this story part.");
  }
  return {
    ...story,
    parts: {
      ...story.parts,
      [part]: { factId: fact.id, revision: fact.revision },
    },
  };
}

export function clearStoryPart(story: Story, part: StoryPart): Story {
  const parts = { ...story.parts };
  delete parts[part];
  return { ...story, parts };
}

export function summarizeStory(
  story: Story,
  facts: readonly Fact[],
  now: Date,
) {
  const timestamp = now.toISOString();
  const missingParts = storyParts.filter((part) => {
    const reference = story.parts[part];
    if (!reference) return true;
    const candidates = facts.filter((fact) =>
      matchesStoryPart(story, part, fact, timestamp),
    );
    return (
      distinctFactValues(candidates) !== 1 ||
      !candidates.some(
        (fact) =>
          fact.id === reference.factId && fact.revision === reference.revision,
      )
    );
  });
  const status = requiredStoryParts.some((part) => missingParts.includes(part))
    ? "incomplete"
    : "complete";
  return { status, missingParts } as const;
}

export function nextStoryQuestion(
  story: Story,
  facts: readonly Fact[],
  now: Date,
) {
  const { missingParts } = summarizeStory(story, facts, now);
  const part =
    requiredStoryParts.find((candidate) => missingParts.includes(candidate)) ??
    missingParts[0];
  return part ? { part, prompt: storyPrompts[part] } : null;
}

export * from "./experience";
