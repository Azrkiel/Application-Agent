import { describe, expect, it } from "vitest";
import type { Fact } from "@application-agent/contracts";
import {
  clearStoryPart,
  createInterview,
  createStory,
  interviewStateSchema,
  nextInterviewQuestion,
  nextStoryQuestion,
  onboardingQuestions,
  recordInterviewDecision,
  setStoryPart,
  storySchema,
  summarizeStory,
  type InterviewState,
  type StoryPart,
} from "./index";

const owner = "owner";
const now = new Date("2025-01-01T00:00:00.000Z");
const later = new Date("2025-02-01T00:00:00.000Z");

it("validates persisted applicant records and rejects raw answers", () => {
  const ownerId = "00000000-0000-4000-8000-000000000001";
  const storyId = "00000000-0000-4000-8000-000000000002";
  const decision = {
    kind: "skipped",
    questionId: "contact-name",
    recordedAt: now.toISOString(),
  };
  const interview = { ...createInterview(ownerId), decisions: [decision] };
  const story = createStory(ownerId, storyId);
  expect(
    interviewStateSchema.parse(JSON.parse(JSON.stringify(interview))),
  ).toEqual(interview);
  expect(storySchema.parse(JSON.parse(JSON.stringify(story)))).toEqual(story);
  expect(
    interviewStateSchema.safeParse({ ...interview, schemaVersion: 2 }).success,
  ).toBe(false);
  expect(
    interviewStateSchema.safeParse({
      ...interview,
      decisions: [{ ...decision, answer: "Synthetic answer" }],
    }).success,
  ).toBe(false);
  expect(
    storySchema.safeParse({ ...story, parts: { result: "Synthetic answer" } })
      .success,
  ).toBe(false);
  expect(
    storySchema.safeParse({
      ...story,
      parts: { other: { factId: ownerId, revision: 1 } },
    }).success,
  ).toBe(false);
});
function fact(canonicalKey: string, overrides: Partial<Fact> = {}): Fact {
  return {
    id: canonicalKey,
    canonicalKey,
    ownerId: owner,
    schemaVersion: 1,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    revision: 1,
    state: "confirmed",
    value: { kind: "text", value: "Synthetic answer" },
    scope: { kind: "global" },
    sensitivity: "ordinary",
    sourceSpanIds: [],
    sharingConsent: false,
    confirmationId: "confirm",
    ...overrides,
  } as Fact;
}

describe("onboarding interview", () => {
  it("offers a single prioritized question and resumes after skip and decline", () => {
    const questions = [...onboardingQuestions].reverse();
    const empty = createInterview(owner);
    expect(nextInterviewQuestion(empty, questions, [], now)?.id).toBe(
      "contact-name",
    );
    expect(() =>
      recordInterviewDecision(empty, questions, [], now, "education", {
        kind: "skipped",
      }),
    ).toThrow("current");
    const skipped = recordInterviewDecision(
      empty,
      questions,
      [],
      now,
      "contact-name",
      { kind: "skipped" },
    );
    const declined = recordInterviewDecision(
      skipped,
      questions,
      [],
      now,
      "contact-email",
      { kind: "declined" },
    );
    const restored = JSON.parse(JSON.stringify(declined)) as InterviewState;
    expect(nextInterviewQuestion(restored, questions, [], now)?.id).toBe(
      "education",
    );
    expect(restored.decisions.map(({ kind }) => kind)).toEqual([
      "skipped",
      "declined",
    ]);
  });

  it("requires confirmed memory and re-asks expired answers without duplicating current ones", () => {
    const initial = createInterview(owner);
    const name = fact("full name", { validUntil: later.toISOString() });
    expect(() =>
      recordInterviewDecision(
        initial,
        onboardingQuestions,
        [],
        now,
        "contact-name",
        { kind: "confirmed", factId: name.id },
      ),
    ).toThrow("Confirm");
    const accepted = recordInterviewDecision(
      initial,
      onboardingQuestions,
      [name],
      now,
      "contact-name",
      { kind: "confirmed", factId: name.id },
    );
    expect(
      recordInterviewDecision(
        accepted,
        onboardingQuestions,
        [name],
        now,
        "contact-name",
        { kind: "confirmed", factId: name.id },
      ),
    ).toBe(accepted);
    expect(
      nextInterviewQuestion(accepted, onboardingQuestions, [name], now)?.id,
    ).toBe("contact-email");
    expect(
      nextInterviewQuestion(accepted, onboardingQuestions, [name], later)?.id,
    ).toBe("contact-name");
  });

  it("rechecks corrected, missing and conflicting facts after a saved confirmation", () => {
    const name = fact("full name");
    const accepted = recordInterviewDecision(
      createInterview(owner),
      onboardingQuestions,
      [name],
      now,
      "contact-name",
      { kind: "confirmed", factId: name.id },
    );
    const correction = fact("full name", {
      id: "correction",
      supersedesId: name.id,
      value: { kind: "text", value: "Corrected synthetic answer" },
    });
    const previous = { ...name, state: "superseded" as const };

    expect(
      nextInterviewQuestion(
        accepted,
        onboardingQuestions,
        [previous, correction],
        now,
      )?.id,
    ).toBe("contact-email");
    for (const records of [[previous], [name, correction]]) {
      expect(
        nextInterviewQuestion(accepted, onboardingQuestions, records, now)?.id,
      ).toBe("contact-name");
    }
  });

  it("treats conflicting, wrong-owner, candidate and out-of-scope facts as insufficient", () => {
    const state = createInterview(owner);
    const first = fact("full name");
    const second = fact("full name", {
      id: "another",
      value: { kind: "text", value: "Another synthetic value" },
    });
    for (const facts of [
      [first, second],
      [fact("full name", { ownerId: "different-owner" })],
      [fact("full name", { state: "candidate" })],
      [
        fact("full name", {
          scope: { kind: "employer", id: "different-employer" },
        }),
      ],
    ]) {
      expect(
        nextInterviewQuestion(state, onboardingQuestions, facts, now)?.id,
      ).toBe("contact-name");
    }
  });
});

describe("story bank", () => {
  const story = createStory(owner, "story");
  const storyFact = (part: StoryPart, overrides?: Partial<Fact>) =>
    fact(`story.${part}`, { entityId: story.id, ...overrides });

  it("stores fact refs, keeps missing results and roles explicit, and asks one direct follow-up", () => {
    const answers = [
      storyFact("situation"),
      storyFact("task"),
      storyFact("action"),
    ];
    const built = setStoryPart(
      setStoryPart(
        setStoryPart(story, "situation", answers[0], now),
        "task",
        answers[1],
        now,
      ),
      "action",
      answers[2],
      now,
    );
    expect(JSON.stringify(built)).not.toContain("Synthetic answer");
    expect(summarizeStory(built, answers, now)).toEqual({
      status: "incomplete",
      missingParts: ["result", "role", "metric", "context", "reflection"],
    });
    expect(nextStoryQuestion(built, answers, now)).toEqual({
      part: "result",
      prompt: "What outcome, if any, did you observe?",
    });
    expect(() => setStoryPart(built, "role", answers[2], now)).toThrow(
      "confirmed fact",
    );
  });

  it("surfaces stale, deleted, or conflicting references and allows removing a part", () => {
    const action = storyFact("action");
    const built = setStoryPart(story, "action", action, now);
    expect(summarizeStory(built, [action], now).missingParts).not.toContain(
      "action",
    );
    for (const facts of [
      [{ ...action, revision: 2 }],
      [{ ...action, deletedAt: now.toISOString() }],
      [
        action,
        storyFact("action", {
          id: "conflicting",
          value: { kind: "text", value: "Different synthetic action" },
        }),
      ],
    ]) {
      expect(summarizeStory(built, facts, now).missingParts).toContain(
        "action",
      );
    }
    expect(clearStoryPart(built, "action").parts).toEqual({});
  });

  it("requires confirmed metrics of the correct type and exposes optional parts", () => {
    expect(() =>
      setStoryPart(story, "metric", storyFact("metric"), now),
    ).toThrow("confirmed fact");
    const metric = storyFact("metric", { value: { kind: "number", value: 0 } });
    const answers = [
      storyFact("situation"),
      storyFact("task"),
      storyFact("action"),
      storyFact("result"),
      storyFact("role"),
      metric,
    ];
    const parts = [
      "situation",
      "task",
      "action",
      "result",
      "role",
      "metric",
    ] as const;
    const completed = parts.reduce(
      (draft, part, index) => setStoryPart(draft, part, answers[index], now),
      story,
    );
    expect(summarizeStory(completed, answers, now)).toEqual({
      status: "complete",
      missingParts: ["context", "reflection"],
    });
  });
});
