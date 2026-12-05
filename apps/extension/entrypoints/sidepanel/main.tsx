import { ExperienceLibrary } from "../../src/experience";
import { resolveExperienceProposal } from "../../src/experience-proposals";
import { ApplicationDetection } from "../../src/detection";
import { ApplicantInterview } from "../../src/applicant";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { Fact } from "@application-agent/contracts";
import {
  MemoryConflict,
  type Memory,
  type MemorySession,
} from "@application-agent/memory";
import {
  fitsField,
  key,
  manual,
  resolve,
  validateProfile,
  type Field,
  type Proposal,
} from "../../src/core";
import {
  applicationSessionKey,
  assertCurrentPage,
  fillApproved,
  isSameApplicationSession,
  scanPage,
  scanHasChanges,
  type PageScan,
} from "../../src/page-client";
import {
  employerScope,
  factRecord,
  legacyRecords,
  matchingFacts,
  selectScope,
  VaultGate,
} from "../../src/vault";
import {
  CandidateSources,
  ApplicationMaterials,
  ResumeMaterials,
  WrittenArtifacts,
} from "../../src/materials";
import { FactReuseEditor } from "../../src/fact-reuse";
import { useDraftConnection } from "../../src/draft-connection";
import "./panel.css";

type ReviewedAnswer = {
  proposal: Proposal;
  experience?: Exclude<
    ReturnType<typeof resolveExperienceProposal>,
    { kind: "no-match" }
  >;
};
type FieldReview = ReviewedAnswer & { field: Field };

function openDetails(id: string) {
  const details = document.getElementById(id);
  if (!(details instanceof HTMLDetailsElement)) return;
  details.open = true;
  details.querySelector("summary")?.focus();
}

function ScopeControl({
  page,
  initial = "global",
}: {
  page: PageScan | null;
  initial?: string;
}) {
  return (
    <label>
      Remember for
      <select name="scope" defaultValue={initial}>
        <option value="global">All applications</option>
        <option value="employer" disabled={!page || !employerScope(page.url)}>
          {page && employerScope(page.url)
            ? "This employer only"
            : "Employer unavailable"}
        </option>
        <option value="application" disabled={!page}>
          This application only
        </option>
        <option value="question" disabled={!page}>
          This question on this application
        </option>
        <option value="never">Save without reusing</option>
      </select>
    </label>
  );
}

function SharingControl({ initial = false }: { initial?: boolean }) {
  return (
    <label>
      <input name="sharingConsent" type="checkbox" defaultChecked={initial} />{" "}
      Allow inclusion in reviewed ChatGPT prompts
    </label>
  );
}

function ExpiryControl({ date }: { date?: string }) {
  return (
    <label>
      Expiry date (optional, UTC)
      <input name="expiry" type="date" defaultValue={date?.slice(0, 10)} />
    </label>
  );
}

const scopeLabel = {
  global: "All applications",
  employer: "This employer only",
  application: "This application only",
  question: "This question on this application",
  never: "Never reuse",
};

function printable(fact: Fact) {
  return fact.value.kind === "date"
    ? fact.value.value.date
    : String(fact.value.value);
}

function FactEvidence({ fact, memory }: { fact: Fact; memory: Memory }) {
  return memory.spans
    .filter((span) => fact.sourceSpanIds.includes(span.id))
    .map((span) => (
      <blockquote key={span.id}>
        {span.quote}
        <small>
          {memory.documents.find(({ id }) => id === span.sourceId)?.title}
          {" · Source revision "}
          {span.sourceRevision}
          {span.page && ` · Page ${span.page}`}
          {span.paragraph && ` · Paragraph ${span.paragraph}`}
          {" · Offsets "}
          {span.start}–{span.end}
        </small>
      </blockquote>
    ));
}

function FactEditor({
  fact,
  memory,
  onEdit,
  onDelete,
}: {
  fact: Fact;
  memory: Memory;
  onEdit: (fact: Fact, form: HTMLFormElement) => void;
  onDelete: (fact: Fact) => void;
}) {
  const history: Fact[] = [];
  const visited = new Set([fact.id]);
  let previousId = fact.supersedesId;
  while (previousId && !visited.has(previousId)) {
    const previous = memory.facts.find(
      ({ id, state }) => id === previousId && state === "superseded",
    );
    if (!previous || previous.deletedAt) break;
    history.push(previous);
    visited.add(previous.id);
    previousId = previous.supersedesId;
  }
  return (
    <article>
      <strong>{fact.canonicalKey}</strong>
      <p>{printable(fact)}</p>
      <small>
        {fact.state} ·{" "}
        {fact.scope.kind === "question" &&
        !fact.scope.id.startsWith("application:")
          ? "This interview question only"
          : scopeLabel[fact.scope.kind]}
        {" · Recorded "}
        {(fact.observedAt ?? fact.createdAt).slice(0, 10)} UTC
        {fact.validUntil && ` · Expires ${fact.validUntil.slice(0, 10)} UTC`}
      </small>
      <small>
        {fact.sensitivity} ·{" "}
        {fact.sharingConsent ? "Sharing allowed with review" : "Local use"}
      </small>
      <FactEvidence fact={fact} memory={memory} />
      {fact.state === "confirmed" && !fact.sourceSpanIds.length && (
        <small>Confirmed by the applicant</small>
      )}
      {history.length > 0 && (
        <details>
          <summary>Previous values and sources</summary>
          {history.map((previous) => (
            <section key={previous.id}>
              <p>{printable(previous)}</p>
              <small>Superseded · {previous.updatedAt.slice(0, 10)} UTC</small>
              <FactEvidence fact={previous} memory={memory} />
            </section>
          ))}
        </details>
      )}
      {fact.state === "confirmed" &&
        fact.sensitivity === "ordinary" &&
        !manual(fact.canonicalKey) && (
          <form
            key={fact.revision}
            onSubmit={(event) => {
              event.preventDefault();
              onEdit(fact, event.currentTarget);
            }}
          >
            <label>
              Correct answer
              {fact.value.kind === "boolean" ? (
                <select name="answer" defaultValue={printable(fact)}>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              ) : fact.value.kind === "text" ? (
                <textarea
                  name="answer"
                  defaultValue={printable(fact)}
                  required
                />
              ) : (
                <input
                  name="answer"
                  type={fact.value.kind === "number" ? "number" : "text"}
                  step={fact.value.kind === "number" ? "any" : undefined}
                  defaultValue={printable(fact)}
                  required
                />
              )}
            </label>
            <ExpiryControl date={fact.validUntil} />
            <SharingControl initial={fact.sharingConsent} />
            <button>Confirm correction</button>
          </form>
        )}
      <button onClick={() => onDelete(fact)}>Delete fact</button>
    </article>
  );
}

function ClarificationForm({
  field,
  page,
  onConfirm,
  onDismiss,
}: {
  field: Field;
  page: PageScan | null;
  onConfirm: (values: FormData) => void;
  onDismiss: (decision: "skipped" | "declined") => void;
}) {
  const [preview, setPreview] = useState<FormData>();
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (preview) {
          onConfirm(preview);
          return;
        }
        const values = new FormData(event.currentTarget);
        const answer = String(values.get("answer") ?? "").trim();
        const candidate = resolve(
          field,
          [
            {
              id: field.id,
              question: field.label,
              answer,
              scope: "global",
              confirmed: true,
            },
          ],
          "",
        );
        if (candidate.status !== "verified") {
          setError(candidate.reason);
          return;
        }
        setError("");
        setPreview(values);
      }}
    >
      <p>What is your answer to “{field.label}”?</p>
      <div hidden={Boolean(preview)}>
        <label>
          Confirmed answer
          <textarea name="answer" required />
        </label>
        <ScopeControl page={page} initial="application" />
        <ExpiryControl />
        <SharingControl />
      </div>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <section aria-label="Fact to confirm">
          <p>{field.label}</p>
          <blockquote>{String(preview.get("answer")).trim()}</blockquote>
          <p>
            {
              scopeLabel[
                String(preview.get("scope")) as keyof typeof scopeLabel
              ]
            }
          </p>
          <p>
            {preview.get("expiry")
              ? `Expires ${preview.get("expiry")} UTC`
              : "No expiry"}
          </p>
          <p>
            {preview.has("sharingConsent")
              ? "Sharing allowed with review"
              : "Local use"}
          </p>
          <button type="button" onClick={() => setPreview(undefined)}>
            Edit answer
          </button>
        </section>
      )}
      <button>{preview ? "Confirm and remember" : "Review answer"}</button>
      <button type="button" onClick={() => onDismiss("skipped")}>
        Skip question
      </button>
      <button type="button" onClick={() => onDismiss("declined")}>
        Decline to answer
      </button>
    </form>
  );
}

function UnlockedPanel({
  session,
  lock,
}: {
  session: MemorySession;
  lock: () => void;
}) {
  const [memory, setMemory] = useState(() => session.snapshot());
  const [page, setPage] = useState<PageScan | null>(null);
  const [rejected, setRejected] = useState<Map<string, string>>(new Map());
  const draftConnection = useDraftConnection();
  const [approved, setApproved] = useState<Map<string, string>>(new Map());
  const [drafts, setDrafts] = useState<
    Map<string, { scanId: string; revision: number; proposal: Proposal }>
  >(new Map());
  const [dismissed, setDismissed] = useState<
    Map<string, "skipped" | "declined">
  >(new Map());
  function dismiss(fieldId: string, decision: "skipped" | "declined") {
    setDismissed((current) => new Map(current).set(fieldId, decision));
  }
  const [status, setStatus] = useState("Open an application and click Scan.");
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const pageRef = useRef<PageScan | null>(null);
  const operation = useRef(false);
  const activation = useRef(0);

  function changePage(next: PageScan | null) {
    pageRef.current = next;
    setPage(next);
  }

  useEffect(() => {
    void chrome.storage.local
      .get("profile")
      .then(({ profile }) => setLegacy(profile !== undefined))
      .catch((error: unknown) => setStatus(String(error)));
  }, []);

  useEffect(() => {
    function clearReview() {
      setRejected(new Map());
      setApproved(new Map());
      setDrafts(new Map());
      setDismissed(new Map());
    }
    function invalidate() {
      changePage(null);
      clearReview();
      setStatus("Application changed. Scan the current page.");
    }
    const activated: Parameters<
      typeof chrome.tabs.onActivated.addListener
    >[0] = ({ tabId }) => {
      activation.current++;
      if (pageRef.current && tabId !== pageRef.current.tabId) invalidate();
    };
    const updated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (
      tabId,
      info,
    ) => {
      const current = pageRef.current;
      if (current?.tabId !== tabId) return;
      // Chrome can report loading for both a same-document transition and a
      // frame reload. The refresh verifies the top document before scanning.
      if (info.url && info.url !== current.url) clearReview();
    };
    const removed: Parameters<typeof chrome.tabs.onRemoved.addListener>[0] = (
      tabId,
    ) => {
      if (tabId === pageRef.current?.tabId) invalidate();
    };
    chrome.tabs.onActivated.addListener(activated);
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onRemoved.addListener(removed);
    return () => {
      pageRef.current = null;
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
    };
  }, []);

  useEffect(() => {
    if (!page || busy) return;
    let closed = false;
    let pending = false;
    const timer = window.setInterval(() => {
      if (pending || operation.current) return;
      pending = true;
      void scanHasChanges(page)
        .then((changed) => {
          if (!closed && changed && pageRef.current === page)
            return run(() => refreshPage(page, true));
        })
        .finally(() => {
          pending = false;
        });
    }, 500);
    return () => {
      closed = true;
      window.clearInterval(timer);
    };
    // run and refreshPage read only the page supplied here and live refs.
  }, [page, busy]);

  const now = new Date();
  const proposals = (page?.fields ?? []).map((field): FieldReview => {
    const experience = resolveExperienceProposal(field, memory, page, now);
    if (experience.kind !== "no-match") {
      return { field, proposal: experience.proposal, experience };
    }
    const deterministic = resolve(
      field,
      matchingFacts(memory, page, field.label),
      "",
    );
    const draft = drafts.get(field.id);
    const validDraft =
      deterministic.status === "unknown" &&
      !deterministic.blockedByConflict &&
      draft &&
      draft.scanId === page?.scanId &&
      draft.revision === memory.revision &&
      fitsField(field, draft.proposal.value);
    return { field, proposal: validDraft ? draft.proposal : deterministic };
  });
  const approvalKey = ({ field, proposal, experience }: FieldReview) =>
    JSON.stringify([
      memory.ownerId,
      memory.revision,
      page?.tabId,
      page?.documentId,
      page?.scope,
      applicationSessionKey(page),
      field,
      proposal.status,
      proposal.value,
      proposal.evidence,
      experience?.kind === "resolved" ? experience.evidenceKey : null,
    ]);
  const isApproved = (review: FieldReview) =>
    approved.get(review.proposal.id) === approvalKey(review);
  function reviewAnswer(review: FieldReview, checked: boolean) {
    setRejected((current) => {
      const next = new Map(current);
      next.delete(review.field.id);
      return next;
    });
    setApproved((current) => {
      const next = new Map(current);
      if (checked) next.set(review.proposal.id, approvalKey(review));
      else next.delete(review.proposal.id);
      return next;
    });
  }

  function reviewHasCurrentEvidence(review: FieldReview) {
    const { field, proposal, experience } = review;
    if (!fitsField(field, proposal.value)) return false;
    if (experience) {
      const current = resolveExperienceProposal(field, memory, page);
      return (
        current.kind === "resolved" &&
        approvalKey({
          field,
          proposal: current.proposal,
          experience: current,
        }) === approvalKey(review)
      );
    }
    const facts = matchingFacts(memory, page, field.label);
    const current = resolve(field, facts, "");
    if (proposal.status === "verified")
      return approvalKey({ field, proposal: current }) === approvalKey(review);
    const eligible = new Set(facts.map(({ id }) => id));
    return (
      current.status === "unknown" &&
      !current.blockedByConflict &&
      proposal.evidence.length > 0 &&
      proposal.evidence.every((id) => eligible.has(id))
    );
  }

  const unanswered = proposals.filter(
    ({ field, proposal }) =>
      proposal.status === "unknown" && !dismissed.has(field.id),
  );
  const clarification =
    unanswered.find(({ field }) => field.required) ?? unanswered[0];

  function invalidateReview() {
    setRejected(new Map());
    setDrafts(new Map());
    setApproved(new Map());
  }

  async function run<T>(action: () => Promise<T>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    try {
      return await action();
    } catch (error) {
      invalidateReview();
      setStatus(error instanceof Error ? error.message : String(error));
      if (error instanceof MemoryConflict) {
        // Keep the actionable error visible and prevent further writes from
        // this stale session until the user locks and unlocks it again.
        changePage(null);
      }
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  async function refreshPage(previous: PageScan | null, automatic = false) {
    const expectedActivation = activation.current;
    let scanned;
    try {
      scanned = await scanPage(automatic ? (previous ?? undefined) : undefined);
    } catch (error) {
      if (!automatic) throw error;
      if (pageRef.current === previous) {
        changePage(null);
        setDismissed(new Map());
        setStatus("Application changed. Scan the current page.");
      }
      invalidateReview();
      return;
    }
    if (
      expectedActivation !== activation.current ||
      pageRef.current !== previous
    )
      return;
    const sameSession = isSameApplicationSession(previous, scanned);
    if (sameSession) {
      const ids = new Set(scanned.fields.map(({ id }) => id));
      setApproved(
        (current) => new Map([...current].filter(([id]) => ids.has(id))),
      );
      setDismissed(
        (current) => new Map([...current].filter(([id]) => ids.has(id))),
      );
      setDrafts(
        (current) =>
          new Map(
            [...current]
              .filter(
                ([id, draft]) =>
                  ids.has(id) && draft.scanId === previous.scanId,
              )
              .map(([id, draft]) => [id, { ...draft, scanId: scanned.scanId }]),
          ),
      );
    } else {
      invalidateReview();
      setDismissed(new Map());
    }
    changePage(scanned);
    if (!automatic || !sameSession)
      setStatus(`Scanned ${scanned.fields.length} supported fields.`);
  }

  async function update(change: (draft: Memory) => void) {
    await session.update(change);
    setMemory(session.snapshot());
    invalidateReview();
  }

  function confirmAnswer(
    values: FormData,
    field?: Field,
    form?: HTMLFormElement,
  ) {
    void run(async () => {
      const question = field?.label ?? String(values.get("question"));
      const answer = String(values.get("answer"));
      const scope = selectScope(String(values.get("scope")), page, question);
      if (page && (field || !["global", "never"].includes(scope.kind))) {
        await assertCurrentPage(page);
        if (pageRef.current !== page)
          throw Error("Review the current application first.");
      }
      const expiry = dateFrom(values);
      const next = factRecord(
        memory,
        question,
        answer,
        scope,
        values.has("sharingConsent"),
        expiry,
      );
      // Keep conflicting facts until the user explicitly chooses to replace
      // them; confirming a candidate alone never resolves a scope conflict.
      const same = (fact: Fact) =>
        fact.state === "confirmed" &&
        !fact.deletedAt &&
        fact.canonicalKey === key(question) &&
        JSON.stringify(fact.scope) === JSON.stringify(scope);
      if (
        memory.facts.some(same) &&
        !confirm("Replace previously confirmed answers in this scope?")
      )
        return;
      await update((draft) => {
        draft.facts = draft.facts.map((fact) =>
          same(fact) ? supersede(fact) : fact,
        );
        draft.facts.push(next);
      });
      form?.reset();
      setStatus("Confirmed fact saved.");
    });
  }

  function editFact(fact: Fact, form: HTMLFormElement) {
    const values = new FormData(form);
    void run(async () => {
      const answer = String(values.get("answer") ?? "").trim();
      if (
        !answer ||
        manual(fact.canonicalKey) ||
        (fact.value.kind === "text" && manual(answer))
      )
        throw Error("Enter an answer without protected information.");
      const editedValue = correctedValue(fact.value, answer);
      const sameValue = answer === printable(fact);
      const validUntil =
        values.get("expiry") === fact.validUntil?.slice(0, 10)
          ? fact.validUntil
          : dateFrom(values);

      await update((draft) => {
        const index = reviewedFactIndex(draft, fact);
        const previous = draft.facts[index];
        const historical = supersede(previous);
        draft.facts[index] = historical;
        draft.facts.push({
          ...previous,
          id: crypto.randomUUID(),
          state: "confirmed",
          value: editedValue,
          confirmationId: crypto.randomUUID(),
          sourceSpanIds: sameValue ? previous.sourceSpanIds : [],
          sharingConsent:
            previous.scope.kind !== "never" && values.has("sharingConsent"),
          validUntil,
          observedAt: sameValue ? previous.observedAt : undefined,
          supersedesId: previous.id,
          revision: 1,
          createdAt: historical.updatedAt,
          updatedAt: historical.updatedAt,
        });
      });
      setStatus("Corrected fact saved.");
    });
  }

  function deleteFact(fact: Fact) {
    void run(async () => {
      if (!confirm("Delete this fact from local memory?")) return;
      await update((draft) => {
        draft.facts.splice(reviewedFactIndex(draft, fact), 1);
      });
      setStatus("Fact deleted.");
    });
  }

  function migrate(text?: string) {
    void run(async () => {
      const stored =
        text === undefined
          ? (await chrome.storage.local.get("profile")).profile
          : JSON.parse(text);
      const profile = validateProfile(stored);
      if (
        !confirm(
          `Move ${profile.facts.length} facts and ${profile.documents.length} sources into encrypted memory?`,
        )
      )
        return;
      const records = await legacyRecords(memory, profile);
      await update((draft) => {
        const ids = new Set(
          [...draft.facts, ...draft.documents, ...draft.spans].map(
            ({ id }) => id,
          ),
        );
        draft.facts.push(...records.facts.filter(({ id }) => !ids.has(id)));
        draft.documents.push(
          ...records.documents.filter(({ id }) => !ids.has(id)),
        );
      });
      if (text === undefined) {
        await chrome.storage.local.remove("profile");
        setLegacy(false);
      }
      setStatus(
        "Legacy profile migrated. Review overlapping facts before reusing them.",
      );
    });
  }

  function downloadBackup() {
    void run(async () => {
      const data = await session.exportEncrypted();
      const url = URL.createObjectURL(
        new Blob([data], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "application-agent-encrypted-backup.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("Encrypted backup exported.");
    });
  }

  return (
    <>
      <header className="panel-header">
        <h1>Application Agent</h1>
        <button onClick={lock}>Lock memory</button>
      </header>
      <main>
        <p id="status" role="status">
          {status}
        </p>
        <fieldset disabled={busy} className="panel-controls">
          <div className="review-actions">
            <button id="scan" onClick={() => void run(() => refreshPage(page))}>
              Scan page
            </button>
            <button
              id="fill"
              disabled={!page || !proposals.some(isApproved)}
              onClick={() =>
                void run(async () => {
                  if (!page) return;
                  await session.assertCurrent(memory.revision);
                  const exact = proposals.filter(
                    (review) =>
                      (review.proposal.status === "verified" ||
                        review.proposal.status === "draft") &&
                      isApproved(review),
                  );
                  if (!exact.every(reviewHasCurrentEvidence)) {
                    throw Error(
                      "An approved answer no longer has current evidence. Review it again.",
                    );
                  }
                  const reviewed = new Map(
                    exact.map((review) => [review.proposal.id, review]),
                  );
                  setApproved(new Map());
                  const { count, firstFailure } = await fillApproved(
                    page,
                    exact.map(({ proposal }) => proposal),
                    async (proposal) => {
                      try {
                        await session.assertCurrent(memory.revision);
                        const review = reviewed.get(proposal.id);
                        return (
                          pageRef.current === page &&
                          !!review &&
                          reviewHasCurrentEvidence(review)
                        );
                      } catch {
                        return false;
                      }
                    },
                  );
                  setStatus(
                    `Filled ${count} approved fields. ${firstFailure ? firstFailure + ". " : ""}Rescan and inspect the page before submitting yourself.`,
                  );
                })
              }
            >
              Fill approved
            </button>
          </div>
          <p className="review-counts">
            {
              proposals.filter(({ proposal }) => proposal.status === "unknown")
                .length
            }{" "}
            unknown ·{" "}
            {
              proposals.filter(({ proposal }) => proposal.status === "manual")
                .length
            }{" "}
            manual
          </p>
          <section id="fields">
            {proposals.map(({ field, proposal, experience }) => (
              <article key={field.id} data-status={proposal.status}>
                <strong id={`review-label-${field.id}`}>
                  {field.label}
                  {field.required ? " *" : ""}
                </strong>
                <small>
                  {proposal.status} — {proposal.reason}
                  {dismissed.get(field.id) &&
                    proposal.status === "unknown" &&
                    ` · Question ${dismissed.get(field.id)}`}
                </small>
                {field.type === "file" && (
                  <p>Choose your file directly in the application.</p>
                )}
                {field.type === "file" &&
                  /\b(?:resume|cv)\b/i.test(
                    field.label.normalize("NFD").replace(/\p{M}/gu, ""),
                  ) && (
                    <button
                      type="button"
                      onClick={() => openDetails("resume-materials")}
                    >
                      Open résumé export
                    </button>
                  )}
                {(proposal.status === "verified" ||
                  proposal.status === "draft") && (
                  <>
                    <p>{proposal.value}</p>
                    {proposal.evidence.map((id) => {
                      const fact = memory.facts.find((item) => item.id === id);
                      if (!fact) return null;
                      return (
                        <section key={id} aria-label="Answer evidence">
                          <small>
                            {fact.canonicalKey} — {printable(fact)}
                          </small>
                          {fact.sourceSpanIds.length ? (
                            <FactEvidence fact={fact} memory={memory} />
                          ) : (
                            <small>Confirmed by the applicant</small>
                          )}
                        </section>
                      );
                    })}
                    <label>
                      <input
                        type="checkbox"
                        aria-describedby={`review-label-${field.id}`}
                        checked={isApproved({ field, proposal, experience })}
                        onChange={(event) =>
                          reviewAnswer(
                            { field, proposal, experience },
                            event.target.checked,
                          )
                        }
                      />{" "}
                      Approve this exact answer
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const review = { field, proposal, experience };
                        reviewAnswer(review, false);
                        setRejected((current) =>
                          new Map(current).set(field.id, approvalKey(review)),
                        );
                      }}
                    >
                      Reject answer
                    </button>
                    {rejected.get(field.id) ===
                      approvalKey({ field, proposal, experience }) && (
                      <small>Answer rejected</small>
                    )}
                  </>
                )}
                {clarification?.field.id === field.id &&
                  (proposal.blockedByConflict ? (
                    <>
                      <p>
                        Which stored answer is correct for this application?
                      </p>
                      <button
                        type="button"
                        onClick={() => openDetails("applicant-memory")}
                      >
                        Review conflicting facts
                      </button>
                      <button
                        type="button"
                        onClick={() => dismiss(field.id, "skipped")}
                      >
                        Skip question
                      </button>
                      <button
                        type="button"
                        onClick={() => dismiss(field.id, "declined")}
                      >
                        Decline to answer
                      </button>
                    </>
                  ) : experience ? (
                    <>
                      <p>
                        Which confirmed employment role does this field ask for?
                      </p>
                      <button
                        type="button"
                        onClick={() => openDetails("experience-library")}
                      >
                        Review experience details
                      </button>
                      <button
                        type="button"
                        onClick={() => dismiss(field.id, "skipped")}
                      >
                        Skip question
                      </button>
                    </>
                  ) : (
                    <ClarificationForm
                      key={applicationSessionKey(page) + ":" + memory.revision}
                      field={field}
                      page={page}
                      onConfirm={(values) => confirmAnswer(values, field)}
                      onDismiss={(decision) => dismiss(field.id, decision)}
                    />
                  ))}
              </article>
            ))}
          </section>
          <details id="applicant-memory">
            <summary>Applicant memory</summary>
            <p>Store confirmed facts only. Memory and backups are encrypted.</p>
            <section id="facts">
              {memory.facts
                .filter(
                  (fact) => !fact.deletedAt && fact.state !== "superseded",
                )
                .map((fact) => (
                  <section key={fact.id}>
                    <FactEditor
                      fact={fact}
                      memory={memory}
                      onEdit={editFact}
                      onDelete={deleteFact}
                    />
                    <FactReuseEditor
                      key={applicationSessionKey(page)}
                      fact={fact}
                      page={page}
                      update={update}
                      assertCurrent={async () => {
                        if (!page || pageRef.current !== page)
                          throw Error("Scan the current application first.");
                        await assertCurrentPage(page);
                        if (pageRef.current !== page)
                          throw Error("Review the current application first.");
                      }}
                    />
                  </section>
                ))}
            </section>
            <form
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                confirmAnswer(
                  new FormData(event.currentTarget),
                  undefined,
                  event.currentTarget,
                );
              }}
            >
              <label>
                Question
                <input id="question" name="question" required />
              </label>
              <label>
                Answer
                <textarea id="answer" name="answer" required />
              </label>
              <ScopeControl page={page} />
              <ExpiryControl />
              <SharingControl />
              <button id="remember">Confirm and save fact</button>
            </form>
            <button id="export" onClick={downloadBackup}>
              Export encrypted backup
            </button>
            {legacy && (
              <button onClick={() => migrate()}>
                Migrate legacy local memory
              </button>
            )}
            <label>
              Migrate legacy profile JSON
              <input
                type="file"
                id="import"
                accept=".json"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file || file.size > 10_000_000) {
                    setStatus("Select a legacy profile under 10 MB.");
                    return;
                  }
                  void file
                    .text()
                    .then(migrate)
                    .catch((error: unknown) => setStatus(String(error)));
                }}
              />
            </label>
            <button
              id="clear"
              onClick={() =>
                void run(async () => {
                  if (
                    !confirm(
                      "Delete this encrypted vault? Exported copies are unaffected.",
                    )
                  )
                    return;
                  await session.deleteVault();
                  lock();
                })
              }
            >
              Delete vault
            </button>
          </details>
          <ApplicationDetection />
          <ExperienceLibrary memory={memory} update={update} />
          <ApplicantInterview memory={memory} update={update} />
          <CandidateSources memory={memory} update={update} />
          <ApplicationMaterials
            key={applicationSessionKey(page) + ":" + memory.revision}
            memory={memory}
            update={update}
            page={page}
            draftConnection={draftConnection}
            conflictingFieldIds={
              new Set(
                proposals
                  .filter(({ proposal }) => proposal.blockedByConflict)
                  .map(({ field }) => field.id),
              )
            }
            assertCurrent={async () => {
              await session.assertCurrent(memory.revision);
              if (!page || pageRef.current !== page)
                throw Error(
                  "The application changed. Review the current page.",
                );
              await assertCurrentPage(page);
            }}
            invalidateDraft={(fieldId) => {
              if (!drafts.has(fieldId)) return;
              setDrafts((current) => {
                const next = new Map(current);
                next.delete(fieldId);
                return next;
              });
              setApproved((current) => {
                const next = new Map(current);
                next.delete(fieldId);
                return next;
              });
            }}
            onDraft={(proposal) => {
              const field = page?.fields.find(({ id }) => id === proposal.id);
              if (!page || pageRef.current !== page || !field) return;
              if (!fitsField(field, proposal.value)) {
                setStatus("The draft does not meet the field constraints.");
                return;
              }
              setDrafts((current) =>
                new Map(current).set(proposal.id, {
                  proposal,
                  scanId: page.scanId,
                  revision: memory.revision,
                }),
              );
              reviewAnswer({ field, proposal }, false);
            }}
          />
          <WrittenArtifacts memory={memory} />
          <ResumeMaterials
            memory={memory}
            page={page}
            assertCurrent={async () => {
              await session.assertCurrent(memory.revision);
              if (page) await assertCurrentPage(page);
            }}
          />
        </fieldset>
      </main>
    </>
  );
}

function dateFrom(values: FormData) {
  const date = values.get("expiry");
  return typeof date === "string" && date
    ? new Date(`${date}T00:00:00Z`).toISOString()
    : undefined;
}

function correctedValue(value: Fact["value"], answer: string): Fact["value"] {
  switch (value.kind) {
    case "text":
      return { kind: "text", value: answer };
    case "number":
      return { kind: "number", value: Number(answer) };
    case "boolean":
      return { kind: "boolean", value: answer === "true" };
    case "date":
      return { kind: "date", value: { ...value.value, date: answer } };
  }
}

function reviewedFactIndex(draft: Memory, reviewed: Fact) {
  const index = draft.facts.findIndex(({ id }) => id === reviewed.id);
  const current = draft.facts[index];
  if (
    !current ||
    current.ownerId !== reviewed.ownerId ||
    current.revision !== reviewed.revision ||
    current.deletedAt ||
    current.state === "superseded"
  ) {
    throw Error("This fact changed. Review the saved fact before editing.");
  }
  return index;
}

function supersede(fact: Fact): Fact {
  return {
    ...fact,
    state: "superseded",
    revision: fact.revision + 1,
    updatedAt: new Date().toISOString(),
  };
}

const root = document.getElementById("root");
if (!root) throw Error("Could not load the side panel.");
createRoot(root).render(
  <VaultGate>
    {(session, lock) => <UnlockedPanel session={session} lock={lock} />}
  </VaultGate>,
);
