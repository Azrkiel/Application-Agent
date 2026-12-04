import {
  approveResumeReview,
  buildResumeReview,
  renderResume,
  resumeStoryParts,
  type ResumeEntry,
  type ResumeEvidence,
  type ResumeStory,
} from "@application-agent/resume";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { summarizeStory } from "@application-agent/applicant";
import type { Fact } from "@application-agent/contracts";
import { eligibleFacts, type Memory } from "@application-agent/memory";
import {
  apiProvider,
  formatValue,
  handoffPrompt,
  isApplicationMotivation,
  offlineProvider,
  prepareDraft,
  validateDraft,
  wordCount,
} from "@application-agent/agent-core";
import {
  deriveResumeCandidates,
  MAX_SOURCE_BYTES,
  extractDocument,
} from "@application-agent/ingestion";
import ExtractionWorker from "@application-agent/ingestion/worker?worker";
import { key, manual, type Proposal } from "./core";
import type { PageScan } from "./page-client";
import { applicationId, lookup } from "./vault";
import {
  formatStyleReview,
  observeVoice,
  STYLE_NOTES_LIMIT,
} from "./voice-profile";
import { isEmploymentExperienceField } from "./experience-proposals";
import type { useDraftConnection } from "./draft-connection";
import { WritingRevision } from "./writing-review";
import writingSkill from "../../../skills/writing/SKILL.md?raw";

const WRITING_SKILL_LABEL = "Application Agent writing skill v1";

type Update = (change: (draft: Memory) => void) => Promise<unknown>;
function rawDocument(bytes: Uint8Array) {
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(start, start + 8192)));
  }
  return btoa(parts.join(""));
}

export function recordMetadata(ownerId: string) {
  const now = new Date().toISOString();
  return {
    ownerId,
    id: crypto.randomUUID(),
    schemaVersion: 1 as const,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export function CandidateSources({
  memory,
  update,
}: {
  memory: Memory;
  update: Update;
}) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = memory.facts.find((fact) => fact.state === "candidate");
  const [selected, setSelected] = useState("");
  const opened = memory.documents.find((document) => document.id === selected);
  const pendingSpan = memory.spans.find(
    (span) => span.id === pending?.sourceSpanIds[0],
  );

  async function saveFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("document");
    const kind = data.get("kind");
    if (
      !(file instanceof File) ||
      !file.size ||
      !["resume", "essay", "notes"].includes(String(kind))
    )
      return;
    if (kind === "essay" && data.get("authored") !== "on") {
      setStatus(
        "Confirm that you authored this essay before adding it as a writing sample.",
      );
      return;
    }

    if (file.size > MAX_SOURCE_BYTES) {
      setStatus("Select a document of 8 MiB or less.");
      return;
    }
    setBusy(true);
    try {
      const result = await extractDocument(
        {
          name: file.name,
          mimeType: file.type,
          bytes: await file.arrayBuffer(),
        },
        { createWorker: () => new ExtractionWorker() },
      );
      const candidates =
        kind === "resume" ? deriveResumeCandidates(result) : [];
      const source = {
        ...recordMetadata(memory.ownerId),
        kind: kind as "resume" | "essay" | "notes",
        title: file.name,
        contentHash: result.contentHash,
        parserVersion: result.parserVersion,
        rawRef: rawDocument(result.bytes),
        text: result.text,
        importedAt: new Date().toISOString(),
        sharingConsent: data.get("share") === "on",
      };
      await update((draft) => {
        if (
          draft.documents.some(
            (document) => document.contentHash === source.contentHash,
          )
        ) {
          throw new Error("This document is already in memory.");
        }
        draft.documents.push(source);
        for (const candidate of candidates) {
          const span = {
            ...recordMetadata(draft.ownerId),
            ...candidate.span,
            sourceId: source.id,
            sourceRevision: source.revision,
          };
          draft.spans.push(span);
          draft.facts.push({
            ...recordMetadata(draft.ownerId),
            canonicalKey: candidate.canonicalKey,
            value: candidate.value,
            state: "candidate",
            sourceSpanIds: [span.id],
            sharingConsent: false,
            sensitivity: "unknown",
            scope: { kind: "never" },
          });
        }
      });
      form.reset();
      setSelected(source.id);
      setStatus(
        "Imported. " +
          candidates.length +
          " résumé excerpts await review. " +
          result.warnings.join(" "),
      );
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Could not import document.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmCandidate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const question = String(data.get("question")).trim();
    const answer = String(data.get("candidate")).trim();
    if (
      !pending ||
      !question ||
      !answer ||
      manual(question) ||
      manual(answer)
    ) {
      setStatus(
        "Use an ordinary question and answer. Protected information stays manual.",
      );
      return;
    }
    if (isApplicationMotivation(question)) {
      setStatus(
        "Confirm motivation answers directly for the current application.",
      );
      return;
    }
    try {
      await update((draft) => {
        const next: Fact = {
          ...pending,
          canonicalKey: key(question),
          value: { kind: "text", value: answer },
          state: "confirmed",
          sensitivity: "ordinary",
          confirmationId: crypto.randomUUID(),
          scope: { kind: "global" },
          updatedAt: new Date().toISOString(),
          revision: pending.revision + 1,
          // A corrected value is a newly confirmed statement. The original quote remains on the source.
          sourceSpanIds:
            answer === pendingSpan?.quote ||
            answer === pendingSpan?.quote.replace(/^[-*•]\s+/, "")
              ? pending.sourceSpanIds
              : [],
          sharingConsent: data.get("share") === "on",
        };
        draft.facts = draft.facts.map((fact) =>
          fact.id === pending.id ? next : fact,
        );
      });
      setStatus("Excerpt confirmed and available globally.");
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Could not confirm excerpt.",
      );
    }
  }

  return (
    <details>
      <summary>Import résumé and writing samples</summary>
      <form onSubmit={(event) => void saveFile(event)}>
        <label>
          Document type{" "}
          <select name="kind">
            <option value="resume">Résumé</option>
            <option value="essay">My essay</option>
            <option value="notes">Notes</option>
          </select>
        </label>
        <label>
          Document{" "}
          <input
            name="document"
            type="file"
            accept=".pdf,.docx,.txt,.md,.markdown"
            required
          />
        </label>
        <label>
          <input type="checkbox" name="authored" /> I wrote this essay.
        </label>
        <label>
          <input type="checkbox" name="share" /> Allow excerpts from this
          document in reviewed model prompts.
        </label>
        <button disabled={busy}>Import document</button>
      </form>
      <p role="status">{status}</p>
      {pending && pendingSpan && (
        <form
          key={pending.id}
          onSubmit={(event) => void confirmCandidate(event)}
        >
          <h3>Review résumé excerpt</h3>
          <blockquote>{pendingSpan.quote}</blockquote>
          <p>
            {pendingSpan.page
              ? "Page " + pendingSpan.page
              : "Paragraph " + (pendingSpan.paragraph ?? 1)}
          </p>
          <label>
            What question does it answer? <input name="question" required />
          </label>
          <label>
            Confirmed answer{" "}
            <textarea
              name="candidate"
              required
              defaultValue={pendingSpan.quote}
            />
          </label>
          <label>
            <input name="share" type="checkbox" /> Permit this fact in reviewed
            model prompts.
          </label>
          <button>Confirm for all applications</button>{" "}
          <button
            type="button"
            onClick={() =>
              void update((draft) => {
                draft.facts = draft.facts.map((fact) =>
                  fact.id === pending.id
                    ? {
                        ...fact,
                        state: "declined",
                        revision: fact.revision + 1,
                        updatedAt: new Date().toISOString(),
                      }
                    : fact,
                );
              }).catch((error: unknown) => setStatus(String(error)))
            }
          >
            Decline excerpt
          </button>
        </form>
      )}
      {memory.documents.length > 0 && (
        <label>
          View imported source{" "}
          <select
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">Choose a source</option>
            {memory.documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {opened && (
        <textarea
          readOnly
          value={opened.text}
          aria-label="Extracted source text"
          rows={8}
        />
      )}
    </details>
  );
}

export function ApplicationMaterials({
  memory,
  page,
  conflictingFieldIds,
  draftConnection,
  assertCurrent,
  onDraft,
  invalidateDraft,
  update,
}: {
  memory: Memory;
  page: PageScan | null;
  conflictingFieldIds: ReadonlySet<string>;
  draftConnection: ReturnType<typeof useDraftConnection>;
  assertCurrent: () => Promise<unknown>;
  onDraft: (value: Proposal) => void;
  invalidateDraft?: (fieldId: string) => void;
  update: Update;
}) {
  const [fieldId, setFieldId] = useState("");
  const [mode, setMode] = useState<"local" | "outbound">("local");
  const [allowed, setAllowed] = useState(false);
  const [draft, setDraft] = useState<ReturnType<typeof prepareDraft>>();
  const [validated, setResult] = useState<{
    candidate: ReturnType<typeof prepareDraft>;
    result: ReturnType<typeof validateDraft>;
  }>();
  const [status, setStatus] = useState("");
  const [response, setResponse] = useState("");
  const [sampleId, setSampleId] = useState("");
  const [voiceNotes, setVoiceNotes] = useState("");
  const [revisionEditor, setRevisionEditor] = useState(0);
  const {
    endpoint,
    setEndpoint,
    token,
    setToken,
    connection,
    connectionBusy,
    connectionStatus,
    clearConnection,
    manageConnection,
  } = draftConnection;
  const pending = useRef<AbortController | null>(null);
  const draftAttempt = useRef(0);
  const fields = (page?.fields ?? []).filter(
    (field) =>
      !conflictingFieldIds.has(field.id) &&
      !field.sensitive &&
      !field.existingValuePresent &&
      !manual(field.label) &&
      !isEmploymentExperienceField(field) &&
      field.type === "textarea",
  );
  const selected = fields.find((field) => field.id === fieldId);
  const words = selected?.label.match(/\b(\d{1,5})\s*[- ]?words?\b/i)?.[1];
  const limits = {
    characters: selected?.maxLength ?? undefined,
    words: words ? Number(words) : undefined,
  };
  const sampleExcerpt = memory.documents
    .find(
      (source) =>
        source.id === sampleId &&
        source.ownerId === memory.ownerId &&
        source.kind === "essay" &&
        !source.deletedAt &&
        source.sharingConsent,
    )
    ?.text.slice(0, 500);
  const voice = sampleExcerpt ? observeVoice(sampleExcerpt) : undefined;
  const artifactDraft =
    draft && allowed && draft.memoryRevision === memory.revision
      ? draft
      : undefined;
  const currentDraft =
    selected && artifactDraft?.packet.field.fieldId === selected.id
      ? artifactDraft
      : undefined;
  const result =
    artifactDraft && validated?.candidate === artifactDraft
      ? validated.result
      : undefined;

  function clearDraft() {
    draftAttempt.current += 1;
    pending.current?.abort();
    setDraft(undefined);
    setResult(undefined);
    setResponse("");
    setStatus("");
    if (selected) invalidateDraft?.(selected.id);
  }

  function reviewedPrompt(candidate: NonNullable<typeof currentDraft>) {
    return handoffPrompt(
      candidate.packet,
      `${WRITING_SKILL_LABEL}\n${writingSkill}`,
      formatStyleReview(voice, voiceNotes),
    );
  }

  useEffect(() => {
    return () => pending.current?.abort();
  }, [memory.revision, page?.scanId]);
  const readyForDraft =
    connection?.state === "connected" &&
    (connection.provider === "api-key" || Boolean(connection.connectionId));

  async function execute(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  function prepare(sharing: "local" | "outbound") {
    if (!selected || !page)
      throw new Error("Select a scanned writing question.");
    return prepareDraft(
      memory,
      lookup(page, selected.label),
      { fieldId: selected.id, label: selected.label },
      {
        sharing,
        assistanceAllowed: allowed,
        canonicalKey: key(selected.label),
        writingSampleIds: [sampleId],
      },
    );
  }

  function assertEvidence(candidate: ReturnType<typeof prepareDraft>) {
    const available = new Map(
      eligibleFacts(memory, lookup(page, candidate.packet.field.label)).map(
        (fact) => [fact.id, fact],
      ),
    );
    if (
      candidate.packet.evidence.some((item) => {
        const fact = available.get(item.factId);
        return (
          !fact ||
          fact.revision !== item.factRevision ||
          (mode === "outbound" && !fact.sharingConsent)
        );
      })
    )
      throw Error("The evidence changed or expired. Prepare a fresh draft.");
  }

  async function check(
    text: string,
    candidate: ReturnType<typeof prepareDraft>,
  ) {
    const attempt = draftAttempt.current;
    await assertCurrent();
    if (
      attempt !== draftAttempt.current ||
      !selected ||
      !allowed ||
      candidate.packet.field.fieldId !== selected.id
    ) {
      throw new Error("Scan or selection changed. Prepare a fresh draft.");
    }
    assertEvidence(candidate);
    const next = validateDraft(text, candidate, memory, limits);
    invalidateDraft?.(selected.id);
    setResult({ candidate, result: next });
    setRevisionEditor((version) => version + 1);
    setStatus(next.question ?? "Evidence checked. Review the exact draft.");
  }

  return (
    <details>
      <summary>Draft a written response</summary>
      <label>
        Writing question{" "}
        <select
          value={fieldId}
          onChange={(event) => {
            setFieldId(event.target.value);
            clearDraft();
          }}
        >
          <option value="">Choose a scanned question</option>
          {fields.map((field) => (
            <option key={field.id} value={field.id}>
              {field.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={allowed}
          onChange={(event) => {
            setAllowed(event.target.checked);
            if (!event.target.checked) {
              clearDraft();
            }
          }}
        />{" "}
        This application allows assisted writing.
      </label>
      <label>
        Draft method{" "}
        <select
          value={mode}
          onChange={(event) => {
            setMode(event.target.value === "outbound" ? "outbound" : "local");
            clearDraft();
          }}
        >
          <option value="local">Offline evidence draft</option>
          <option value="outbound">ChatGPT plan or manual handoff</option>
        </select>
      </label>
      {mode === "outbound" && (
        <label>
          Permitted writing sample{" "}
          <select
            value={sampleId}
            onChange={(event) => {
              setSampleId(event.target.value);
              clearDraft();
            }}
          >
            <option value="">No writing sample</option>
            {memory.documents
              .filter(
                (source) =>
                  source.ownerId === memory.ownerId &&
                  source.kind === "essay" &&
                  !source.deletedAt &&
                  source.sharingConsent,
              )
              .map((source) => (
                <option key={source.id} value={source.id}>
                  {source.title}
                </option>
              ))}
          </select>
        </label>
      )}
      {mode === "outbound" && (
        <details>
          <summary>Review writing sample and style</summary>
          {voice && (
            <>
              <blockquote>{sampleExcerpt}</blockquote>
              <dl>
                <dt>Sentences and paragraphs in this excerpt</dt>
                <dd>
                  {voice.sentenceCount} sentences · {voice.paragraphCount}{" "}
                  paragraphs
                </dd>
                <dt>Words per sentence</dt>
                <dd>
                  {voice.shortestSentence}–{voice.longestSentence} · average{" "}
                  {voice.averageSentence}
                </dd>
                <dt>Distinctive punctuation</dt>
                <dd>{voice.punctuation || "None observed"}</dd>
              </dl>
            </>
          )}
          <label>
            Style notes for this handoff (optional)
            <textarea
              value={voiceNotes}
              maxLength={STYLE_NOTES_LIMIT}
              onChange={(event) => {
                setVoiceNotes(event.target.value);
                clearDraft();
              }}
            />
          </label>
          <p>The manual ChatGPT handoff includes these style notes.</p>
        </details>
      )}
      <button
        disabled={!selected || !allowed}
        onClick={() =>
          void execute(async () => {
            const attempt = ++draftAttempt.current;
            pending.current?.abort();
            await assertCurrent();
            if (attempt !== draftAttempt.current) return;
            if (selected) invalidateDraft?.(selected.id);
            const candidate = prepare(mode);
            setDraft(candidate);
            setResult(undefined);
            setResponse("");
            if (mode === "local")
              await check(
                await offlineProvider.generate(
                  candidate.packet,
                  new AbortController().signal,
                ),
                candidate,
              );
            else
              setStatus(
                "Review the evidence and style details before sharing.",
              );
          })
        }
      >
        {mode === "local" ? "Draft locally" : "Prepare outbound prompt"}
      </button>
      {mode === "outbound" && (
        <details open>
          <summary>Connected drafting</summary>
          <label>
            Local draft endpoint{" "}
            <input
              value={endpoint}
              onChange={(event) => {
                pending.current?.abort();
                clearConnection();
                setEndpoint(event.target.value);
              }}
            />
          </label>
          <label>
            Local authorization token{" "}
            <input
              type="password"
              value={token}
              onChange={(event) => {
                pending.current?.abort();
                clearConnection();
                setToken(event.target.value);
              }}
            />
          </label>
          {connection?.provider !== "api-key" &&
            connection?.state !== "connected" && (
              <button
                disabled={!token || connectionBusy}
                onClick={() => void manageConnection("connect")}
              >
                Continue with ChatGPT
              </button>
            )}
          <button
            disabled={!token || connectionBusy}
            onClick={() => void manageConnection("status")}
          >
            Check connection
          </button>
          {connection?.provider === "chatgpt" &&
            connection.state !== "disconnected" && (
              <>
                <button
                  disabled={connectionBusy}
                  onClick={() => {
                    pending.current?.abort();
                    void manageConnection("disconnect");
                  }}
                >
                  Disconnect ChatGPT
                </button>{" "}
                <a
                  href="https://chatgpt.com/settings/usage"
                  target="_blank"
                  rel="noreferrer"
                >
                  Manage usage
                </a>
              </>
            )}
          <p role="status">
            {connectionStatus ||
              (connection?.provider === "api-key"
                ? "Connected with OpenAI API key billing."
                : connection?.state === "connected"
                  ? `Connected to your ChatGPT plan${connection.email ? ` as ${connection.email}` : ""}.`
                  : connection?.state === "permission_required"
                    ? "Allow ChatGPT plan usage to send a draft."
                    : connection?.state === "reauthorize"
                      ? "Continue with ChatGPT to reconnect your account."
                      : "Connect your ChatGPT account to use its plan for eligible drafts.")}
          </p>
          {currentDraft && (
            <>
              <label>
                Review evidence to send{" "}
                <textarea
                  rows={5}
                  value={JSON.stringify(currentDraft.packet, null, 2)}
                  readOnly
                />
              </label>
              <button
                disabled={!readyForDraft || connectionBusy}
                onClick={() =>
                  void execute(async () => {
                    if (!connection || !readyForDraft) return;
                    const provider =
                      connection.provider === "chatgpt"
                        ? `your ChatGPT plan${connection.email ? ` (${connection.email})` : ""}`
                        : "the configured OpenAI API key (API billing)";
                    if (
                      !confirm(
                        `Send the reviewed evidence and sample using ${provider}?`,
                      )
                    )
                      return;
                    pending.current?.abort();
                    const controller = new AbortController();
                    pending.current = controller;
                    try {
                      await assertCurrent();
                      controller.signal.throwIfAborted();
                      assertEvidence(currentDraft);
                      const generated = await apiProvider(
                        endpoint,
                        token,
                        connection,
                      ).generate(currentDraft.packet, controller.signal);
                      controller.signal.throwIfAborted();
                      await check(generated, currentDraft);
                    } finally {
                      if (pending.current === controller)
                        pending.current = null;
                    }
                  })
                }
              >
                Send reviewed packet
              </button>{" "}
              <button onClick={() => pending.current?.abort()}>
                Cancel request
              </button>
            </>
          )}
        </details>
      )}
      {mode === "outbound" && currentDraft && (
        <>
          <p>{WRITING_SKILL_LABEL}</p>
          <label>
            Review and copy to ChatGPT manually{" "}
            <textarea rows={8} value={reviewedPrompt(currentDraft)} readOnly />
          </label>
          <button
            onClick={() =>
              void execute(async () => {
                const attempt = draftAttempt.current;
                await assertCurrent();
                if (attempt !== draftAttempt.current) return;
                assertEvidence(currentDraft);
                await navigator.clipboard.writeText(
                  reviewedPrompt(currentDraft),
                );
                setStatus("Reviewed prompt copied.");
              })
            }
          >
            Copy reviewed prompt
          </button>
          <label>
            Paste structured response{" "}
            <textarea
              rows={5}
              value={response}
              onChange={(event) => setResponse(event.target.value)}
            />
          </label>
          <button
            disabled={!response}
            onClick={() => void execute(() => check(response, currentDraft))}
          >
            Validate pasted response
          </button>
        </>
      )}
      <p role="status">{status}</p>
      {currentDraft && currentDraft.packet.evidence.length > 0 && (
        <WritingRevision
          key={currentDraft.packet.field.fieldId + ":" + revisionEditor}
          packet={currentDraft.packet}
          initial={result?.evidence ?? []}
          limits={limits}
          validatePreview={(revision) => {
            validateDraft(
              JSON.stringify(revision),
              currentDraft,
              memory,
              limits,
            );
          }}
          onEdit={() => {
            draftAttempt.current += 1;
            pending.current?.abort();
            if (selected) invalidateDraft?.(selected.id);
            setResult(undefined);
          }}
          onReview={(revision) =>
            void execute(() => check(JSON.stringify(revision), currentDraft))
          }
        />
      )}
      {result?.value && artifactDraft && (
        <article>
          <h3>Draft for review</h3>
          <p>{result.value}</p>
          <p>
            {wordCount(result.value)} words · {result.value.length} characters
          </p>
          <ul>
            {result.evidence.map((item) => (
              <li key={item.factId}>{item.quote}</li>
            ))}
          </ul>
          {selected && currentDraft && (
            <button
              onClick={() =>
                void execute(async () => {
                  if (
                    !draft ||
                    !result.value ||
                    memory.revision !== draft.memoryRevision
                  )
                    throw new Error("Draft is stale.");
                  const attempt = draftAttempt.current;
                  await assertCurrent();
                  if (attempt !== draftAttempt.current) return;
                  assertEvidence(currentDraft);
                  onDraft({
                    id: selected.id,
                    status: "draft",
                    reason: "Draft from confirmed excerpts.",
                    value: result.value,
                    evidence: result.evidence.map((item) => item.factId),
                  });
                })
              }
            >
              Review this answer for fill
            </button>
          )}
          <button
            onClick={() =>
              void execute(async () => {
                const id = applicationId(page?.scope);
                if (
                  !id ||
                  !draft ||
                  !result.value ||
                  memory.revision !== draft.memoryRevision
                )
                  throw new Error("Draft is stale.");
                if (
                  !confirm(
                    "Save this exact written response as an application artifact?",
                  )
                )
                  return;
                const attempt = draftAttempt.current;
                await assertCurrent();
                if (attempt !== draftAttempt.current) return;
                assertEvidence(artifactDraft);
                const artifact = {
                  id: crypto.randomUUID(),
                  applicationId: id,
                  createdAt: new Date().toISOString(),
                  question: artifactDraft.packet.field.label,
                  value: result.value,
                  evidence: result.evidence.map(({ factId, factRevision }) => ({
                    factId,
                    factRevision,
                  })),
                };
                await update((vault) => {
                  (vault.writingArtifacts ??= []).push(artifact);
                });
              })
            }
          >
            Approve and save response
          </button>
        </article>
      )}
    </details>
  );
}

function resumeOutline(text: string) {
  const [name, ...lines] = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const sections: { heading: string; entries: ResumeEntry[] }[] = [];
  let section = { heading: "Résumé", entries: [] as ResumeEntry[] };
  for (const [index, line] of lines.entries()) {
    const heading = line.replace(/:$/, "");
    if (
      /^(?:summary|profile|experience|professional experience|work experience|employment|education|projects|skills|leadership|awards|certifications|publications|research)$/i.test(
        heading,
      )
    ) {
      if (section.entries.length) sections.push(section);
      section = { heading, entries: [] };
    } else {
      section.entries.push({
        id: String(index),
        text: line,
        kind: /^[-*•]\s+/.test(line) ? "bullet" : "text",
      });
    }
  }
  if (section.entries.length) sections.push(section);
  return { name: name ?? "", sections };
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function WrittenArtifacts({ memory }: { memory: Memory }) {
  if (!memory.writingArtifacts?.length) return null;
  return (
    <details>
      <summary>Saved written responses</summary>
      {memory.writingArtifacts.map((artifact) => (
        <article key={artifact.id}>
          <strong>{artifact.question}</strong>
          <p>{artifact.value}</p>
          <button
            onClick={() =>
              download(
                new Blob([artifact.value], {
                  type: "text/plain;charset=utf-8",
                }),
                "application-response.txt",
              )
            }
          >
            Download response
          </button>
        </article>
      ))}
    </details>
  );
}

function resumeEvidence(
  memory: Memory,
  fact: Fact,
  claim = formatValue(fact.value),
): ResumeEvidence[] {
  return fact.sourceSpanIds.flatMap((id) => {
    const span = memory.spans.find((item) => item.id === id && !item.deletedAt);
    if (
      !span ||
      !memory.documents.some(
        (item) =>
          item.id === span.sourceId &&
          item.revision === span.sourceRevision &&
          !item.deletedAt,
      )
    )
      return [];
    return [
      {
        factId: fact.id,
        factRevision: fact.revision,
        spanId: span.id,
        sourceId: span.sourceId,
        sourceRevision: span.sourceRevision,
        quote: span.quote,
        claim,
        state: fact.state === "confirmed" ? "confirmed" : "candidate",
      },
    ];
  });
}

export function ResumeMaterials({
  memory,
  page,
  assertCurrent,
}: {
  memory: Memory;
  page: PageScan | null;
  assertCurrent: () => Promise<unknown>;
}) {
  const [sourceId, setSourceId] = useState("");
  const [posting, setPosting] = useState("");
  const [review, setReview] = useState<ReturnType<typeof buildResumeReview>>();
  const [approved, setApproved] = useState("");
  const [skipped, setSkipped] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [selectedStories, setSelectedStories] = useState<string[]>([]);
  const [reviewContext, setReviewContext] = useState<{
    revision: number;
    scope: string | undefined;
    expiresAt: string | undefined;
  }>();
  const source = memory.documents.find(
    (item) => item.id === sourceId && item.kind === "resume" && !item.deletedAt,
  );
  const activeReview =
    reviewContext?.revision === memory.revision &&
    reviewContext.scope === page?.scope
      ? review
      : undefined;
  const availableStories = (memory.stories ?? []).filter(
    (story) => story.ownerId === memory.ownerId,
  );

  function reset() {
    setReview(undefined);
    setApproved("");
    setSkipped([]);
  }

  function build(skip: string[]) {
    if (!source?.text.trim() || !posting.trim())
      throw new Error(
        "Select a résumé with extracted text and enter a job posting.",
      );
    const current = eligibleFacts(memory, {
      application: lookup(page).application,
    });
    const evidence = [
      ...current,
      ...memory.facts.filter(
        (fact) =>
          fact.state === "candidate" &&
          !fact.deletedAt &&
          fact.sourceSpanIds.some(
            (id) =>
              memory.spans.find((span) => span.id === id)?.sourceId ===
              source.id,
          ),
      ),
    ].flatMap((fact) => resumeEvidence(memory, fact));
    const now = new Date();
    const eligibleStoryFacts = new Map(
      eligibleFacts(memory, lookup(page), now).map((fact) => [fact.id, fact]),
    );
    let expiresAt: string | undefined;
    const stories = availableStories
      .filter((story) => selectedStories.includes(story.id))
      .map((story) => {
        const parts: ResumeStory = {};
        const { missingParts } = summarizeStory(story, memory.facts, now);
        for (const part of resumeStoryParts) {
          const reference = story.parts[part];
          if (!reference || missingParts.includes(part)) continue;
          const fact = eligibleStoryFacts.get(reference.factId);
          if (
            fact?.state !== "confirmed" ||
            fact.revision !== reference.revision
          )
            continue;
          const value = formatValue(fact.value);
          const claim = fact.units ? `${value} ${fact.units}` : value;
          if (fact.sourceSpanIds.length) {
            const evidence = resumeEvidence(memory, fact, claim).find(
              (item) => item.quote === claim,
            );
            if (evidence) parts[part] = evidence;
          } else if (fact.confirmationId) {
            parts[part] = {
              factId: fact.id,
              factRevision: fact.revision,
              confirmationId: fact.confirmationId,
              quote: claim,
            };
          }
          if (
            parts[part] &&
            fact.validUntil &&
            (!expiresAt || fact.validUntil < expiresAt)
          ) {
            expiresAt = fact.validUntil;
          }
        }
        return parts;
      });
    const result = buildResumeReview({
      posting,
      evidence,
      resume: resumeOutline(source.text),
      skippedRequirementIds: skip,
      stories,
    });
    setReview(result);
    setReviewContext({
      revision: memory.revision,
      scope: page?.scope,
      expiresAt,
    });
    setApproved("");
    setStatus(
      result.nextQuestion?.text ??
        "Review the résumé and evidence before exporting.",
    );
  }

  async function execute(action: () => Promise<void>) {
    try {
      await assertCurrent();
      await action();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  function assertReviewTime() {
    if (
      reviewContext?.expiresAt &&
      reviewContext.expiresAt <= new Date().toISOString()
    ) {
      reset();
      throw new Error(
        "Story evidence expired. Build and review the pack again.",
      );
    }
  }

  return (
    <details id="resume-materials">
      <summary>Tailor and export a résumé</summary>
      <label>
        Original résumé{" "}
        <select
          value={sourceId}
          onChange={(event) => {
            setSourceId(event.target.value);
            reset();
          }}
        >
          <option value="">Choose an imported résumé</option>
          {memory.documents
            .filter((item) => item.kind === "resume" && !item.deletedAt)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
        </select>
      </label>
      <label>
        Job posting{" "}
        <textarea
          rows={5}
          value={posting}
          maxLength={40000}
          onChange={(event) => {
            setPosting(event.target.value);
            reset();
          }}
        />
      </label>
      {availableStories.length > 0 && (
        <fieldset>
          <legend>Interview stories</legend>
          <p>
            Select up to three stories. Each detail must allow reuse for this
            application.
          </p>
          {availableStories.map((story, index) => {
            const selected = selectedStories.includes(story.id);
            return (
              <label key={story.id}>
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={!selected && selectedStories.length >= 3}
                  onChange={(event) => {
                    setSelectedStories(
                      event.currentTarget.checked
                        ? [...selectedStories, story.id]
                        : selectedStories.filter((id) => id !== story.id),
                    );
                    reset();
                  }}
                />
                Story {index + 1}
              </label>
            );
          })}
        </fieldset>
      )}
      <button
        disabled={!source || !posting.trim()}
        onClick={() => void execute(async () => build(skipped))}
      >
        Build review pack
      </button>
      <p role="status">{status}</p>
      {activeReview?.nextQuestion && (
        <>
          <p>
            Confirm the matching excerpt in the résumé import panel, or skip
            this requirement.
          </p>
          <button
            onClick={() =>
              void execute(async () => {
                const next = [
                  ...skipped,
                  activeReview.nextQuestion!.requirementId,
                ];
                setSkipped(next);
                build(next);
              })
            }
          >
            Skip this requirement
          </button>
        </>
      )}
      {activeReview && (
        <>
          <label>
            Review document{" "}
            <textarea rows={12} readOnly value={activeReview.reviewText} />
          </label>
          <label>
            ATS résumé{" "}
            <textarea rows={8} readOnly value={activeReview.atsText} />
          </label>
          <button
            disabled={activeReview.blocked}
            onClick={() =>
              void execute(async () => {
                assertReviewTime();
                setApproved(await approveResumeReview(activeReview));
                setStatus("Exact review and résumé approved for export.");
              })
            }
          >
            Approve exact documents
          </button>
          {approved && (
            <>
              {(["pdf", "docx"] as const).map((format) => (
                <button
                  key={format}
                  onClick={() =>
                    void execute(async () => {
                      assertReviewTime();
                      const file = await renderResume(
                        activeReview,
                        approved,
                        format,
                      );
                      await assertCurrent();
                      assertReviewTime();
                      download(
                        new Blob([Uint8Array.from(file.bytes)], {
                          type: file.mimeType,
                        }),
                        file.fileName,
                      );
                    })
                  }
                >
                  Download résumé {format.toUpperCase()}
                </button>
              ))}
              <button
                onClick={() =>
                  void execute(async () => {
                    assertReviewTime();
                    download(
                      new Blob([activeReview.reviewText], {
                        type: "text/plain;charset=utf-8",
                      }),
                      "resume-review.txt",
                    );
                  })
                }
              >
                Download review pack
              </button>
            </>
          )}
        </>
      )}
    </details>
  );
}
