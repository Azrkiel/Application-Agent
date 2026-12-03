import { useState, type FormEvent } from "react";
import type { Fact } from "@application-agent/contracts";
import type { Memory } from "@application-agent/memory";
import {
  createInterview,
  createStory,
  nextInterviewQuestion,
  nextStoryQuestion,
  onboardingQuestions,
  recordInterviewDecision,
  setStoryPart,
  storyParts,
  summarizeInterview,
  summarizeStory,
} from "@application-agent/applicant";
import { manual } from "./core";
import { factRecord } from "./vault";

type Update = (change: (draft: Memory) => void) => Promise<unknown>;

function validatedAnswer(data: FormData, prompt: string) {
  const answer = String(data.get("answer") ?? "").trim();
  if (
    !answer ||
    manual(prompt) ||
    manual(answer) ||
    /\b[0-9]{3}-[0-9]{2}-[0-9]{4}\b|\b(?:[0-9][ -]?){13,19}\b/.test(answer)
  ) {
    throw Error("Enter an answer without protected information.");
  }
  return answer;
}

function saveAnswer(
  draft: Memory,
  canonicalKey: string,
  label: string,
  answer: string,
  scope: Fact["scope"],
  expiration?: string,
) {
  return {
    ...factRecord(draft, label, answer, scope, false, expiration),
    canonicalKey,
  };
}

const interviewStatus = {
  confirmed: "Confirmed",
  conflict: "Conflicting answers",
  declined: "Declined",
  missing: "Needs an answer",
  skipped: "Skipped",
};

export function ApplicantInterview({
  memory,
  update,
}: {
  memory: Memory;
  update: Update;
}) {
  const [mode, setMode] = useState<"interview" | "story">("interview");
  const [paused, setPaused] = useState(false);
  const [selectedStory, setSelectedStory] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const now = new Date();
  const session = memory.interview ?? createInterview(memory.ownerId);
  const progress = summarizeInterview(
    session,
    onboardingQuestions,
    memory.facts,
    now,
  );
  const active = progress.find(
    ({ status }) => status === "missing" || status === "conflict",
  );
  const question = active?.question;
  const stories = memory.stories ?? [];
  const story = stories.find(({ id }) => id === selectedStory) ?? stories[0];
  const storySummary = story ? summarizeStory(story, memory.facts, now) : null;
  const followUp = story ? nextStoryQuestion(story, memory.facts, now) : null;

  async function commit(change: (draft: Memory) => void, success: string) {
    if (busy) return;
    setBusy(true);
    try {
      await update(change);
      setStatus(success);
      return true;
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Could not save the change.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function decideInterview(
    kind: "skipped" | "declined" | "confirmed",
    data?: FormData,
  ) {
    if (!question) return;
    await commit(
      (draft) => {
        const instant = new Date();
        const current = draft.interview ?? createInterview(draft.ownerId);
        const active = nextInterviewQuestion(
          current,
          onboardingQuestions,
          draft.facts,
          instant,
        );
        if (active?.id !== question.id)
          throw Error("The interview changed. Review the current question.");
        if (kind === "confirmed" && data) {
          const answer = validatedAnswer(data, question.prompt);
          const date = String(data.get("expiry") ?? "");
          const expires = date ? new Date(`${date}T23:59:59.999Z`) : undefined;
          if (expires && !(expires > instant))
            throw Error("Choose a future expiry date.");
          const scope =
            data.get("scope") === "global"
              ? { kind: "global" as const }
              : { kind: "question" as const, id: question.id };
          const fact = saveAnswer(
            draft,
            question.canonicalKey,
            question.prompt,
            answer,
            scope,
            expires?.toISOString(),
          );
          draft.facts.push(fact);
          draft.interview = recordInterviewDecision(
            current,
            onboardingQuestions,
            draft.facts,
            instant,
            question.id,
            { kind, factId: fact.id },
          );
        } else if (kind !== "confirmed") {
          draft.interview = recordInterviewDecision(
            current,
            onboardingQuestions,
            draft.facts,
            instant,
            question.id,
            { kind },
          );
        }
      },
      kind === "confirmed"
        ? "Answer confirmed and saved."
        : kind === "skipped"
          ? "Question skipped."
          : "Question declined.",
    );
  }

  async function startStory() {
    const id = crypto.randomUUID();
    const created = await commit((draft) => {
      draft.stories = [
        ...(draft.stories ?? []),
        createStory(draft.ownerId, id),
      ];
    }, "Story created.");
    if (created) setSelectedStory(id);
  }

  async function saveStory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!story || !followUp) return;
    const data = new FormData(event.currentTarget);
    await commit((draft) => {
      const instant = new Date();
      const current = draft.stories?.find(({ id }) => id === story.id);
      if (
        !current ||
        nextStoryQuestion(current, draft.facts, instant)?.part !== followUp.part
      ) {
        throw Error("The story changed. Review the current question.");
      }
      const answer = validatedAnswer(data, followUp.prompt);
      const canonicalKey = `story.${followUp.part}`;
      const numeric = Number(answer);
      if (followUp.part === "metric" && !Number.isFinite(numeric))
        throw Error("Enter a finite measurement.");
      const value: Fact["value"] =
        followUp.part === "metric"
          ? { kind: "number", value: numeric }
          : { kind: "text", value: answer };
      const units = String(data.get("units") ?? "").trim();
      if (units && manual(units))
        throw Error("Enter units without protected information.");
      const reusable = data.get("scope") === "global";
      const candidate = saveAnswer(
        draft,
        canonicalKey,
        followUp.prompt,
        answer,
        { kind: reusable ? "global" : "never" },
      );
      const fact: Fact = {
        ...candidate,
        entityId: current.id,
        sharingConsent: reusable && data.get("share") === "on",
        value,
        ...(units ? { units } : {}),
      };
      const existing = draft.facts.find(
        (item) =>
          item.entityId === current.id &&
          item.canonicalKey === canonicalKey &&
          item.ownerId === draft.ownerId &&
          item.state === "confirmed" &&
          !item.deletedAt &&
          item.sensitivity === "ordinary" &&
          (!item.validUntil || item.validUntil > instant.toISOString()) &&
          JSON.stringify(item.value) === JSON.stringify(value) &&
          item.units === fact.units,
      );
      const reference = existing
        ? {
            ...existing,
            scope: fact.scope,
            sharingConsent: fact.sharingConsent,
            updatedAt: fact.updatedAt,
            revision: existing.revision + 1,
          }
        : fact;
      const updated = setStoryPart(current, followUp.part, reference, instant);
      const allFacts = existing
        ? draft.facts.map((item) =>
            item.id === existing.id ? reference : item,
          )
        : [...draft.facts, fact];
      if (
        summarizeStory(updated, allFacts, instant).missingParts.includes(
          followUp.part,
        )
      ) {
        throw Error("Conflicting story facts need review in the fact editor.");
      }
      draft.facts = allFacts;
      draft.stories = draft.stories?.map((item) =>
        item.id === current.id ? updated : item,
      );
    }, "Story detail confirmed and saved.");
  }

  return (
    <details>
      <summary>Applicant interview and story bank</summary>
      <label>
        Workspace
        <select
          value={mode}
          disabled={busy}
          onChange={(event) => {
            setMode(
              event.currentTarget.value === "story" ? "story" : "interview",
            );
            setStatus("");
          }}
        >
          <option value="interview">Onboarding interview</option>
          <option value="story">Story bank</option>
        </select>
      </label>
      {mode === "interview" && (
        <>
          <p>
            {progress.filter(({ status }) => status === "confirmed").length} of{" "}
            {progress.length} answers confirmed.
          </p>
          <details>
            <summary>Onboarding progress</summary>
            <ul>
              {progress.map(({ question, status }) => (
                <li key={question.id}>
                  {question.id === "contact-name"
                    ? "Contact name"
                    : question.id === "contact-email"
                      ? "Contact email"
                      : question.topic[0].toUpperCase() +
                        question.topic.slice(1)}
                  {" · "}
                  {interviewStatus[status]}
                </li>
              ))}
            </ul>
          </details>
          {paused ? (
            <>
              <p>
                Interview paused. Confirmed answers and decisions are saved.
              </p>
              <button type="button" onClick={() => setPaused(false)}>
                Resume interview
              </button>
            </>
          ) : question ? (
            <form
              key={question.id}
              onSubmit={(event) => {
                event.preventDefault();
                if (active.status !== "conflict")
                  void decideInterview(
                    "confirmed",
                    new FormData(event.currentTarget),
                  );
              }}
            >
              {active.status === "conflict" ? (
                <p>
                  {question.prompt} Review the conflicting answers in Applicant
                  memory.
                </p>
              ) : (
                <>
                  <label>
                    {question.prompt}
                    <textarea name="answer" required maxLength={2000} />
                  </label>
                  <label>
                    Use of this answer
                    <select name="scope">
                      <option value="question">
                        This interview question only
                      </option>
                      <option value="global">All applications</option>
                    </select>
                  </label>
                  <label>
                    Expiry date (optional, UTC)
                    <input type="date" name="expiry" />
                  </label>
                  <button disabled={busy}>Confirm and save answer</button>
                </>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void decideInterview("skipped")}
              >
                Skip
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void decideInterview("declined")}
              >
                Decline
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPaused(true);
                  setStatus("");
                }}
              >
                Pause interview
              </button>
            </form>
          ) : (
            <p>No questions are pending.</p>
          )}
        </>
      )}
      {mode === "story" && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => void startStory()}
          >
            New story
          </button>
          {story && storySummary && (
            <>
              <label>
                Story
                <select
                  value={story.id}
                  disabled={busy}
                  onChange={(event) =>
                    setSelectedStory(event.currentTarget.value)
                  }
                >
                  {stories.map(({ id }, index) => (
                    <option key={id} value={id}>
                      Story {index + 1}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {storySummary.status === "complete"
                  ? "Core story complete"
                  : "Story incomplete"}
              </p>
              <dl>
                {storyParts.map((part) => {
                  const reference = story.parts[part];
                  const evidence =
                    !storySummary.missingParts.includes(part) &&
                    memory.facts.find(
                      ({ id, revision }) =>
                        id === reference?.factId &&
                        revision === reference.revision,
                    );
                  return (
                    <div key={part}>
                      <dt>{part}</dt>
                      <dd>
                        {evidence
                          ? evidence.value.kind === "date"
                            ? evidence.value.value.date
                            : `${String(evidence.value.value)}${evidence.units ? ` ${evidence.units}` : ""}`
                          : "Unknown"}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {followUp && (
                <form
                  key={`${story.id}:${followUp.part}`}
                  onSubmit={(event) => void saveStory(event)}
                >
                  <label>
                    {followUp.prompt}
                    {followUp.part === "metric" ? (
                      <input type="number" step="any" name="answer" required />
                    ) : (
                      <textarea name="answer" required maxLength={2000} />
                    )}
                  </label>
                  {followUp.part === "metric" && (
                    <label>
                      Units (optional)
                      <input name="units" maxLength={80} />
                    </label>
                  )}
                  <label>
                    Use of this detail
                    <select name="scope">
                      <option value="never">This story only</option>
                      <option value="global">All applications</option>
                    </select>
                  </label>
                  <label>
                    <input name="share" type="checkbox" /> Allow reviewed
                    provider prompts when available to all applications
                  </label>
                  <button disabled={busy}>Confirm and save story detail</button>
                </form>
              )}
            </>
          )}
        </>
      )}
      <p role="status">{status}</p>
    </details>
  );
}
