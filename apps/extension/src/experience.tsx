import { useState, type FormEvent } from "react";
import {
  createExperience,
  experienceFactKey,
  experienceFields,
  experienceKinds,
  isExperienceFieldFact,
  parseExperienceValue,
  readExperienceField,
  searchExperiences,
  setExperienceField,
  type Experience,
  type ExperienceField,
  type ExperienceKind,
} from "@application-agent/applicant";
import type { Fact } from "@application-agent/contracts";
import type { Memory } from "@application-agent/memory";
import { manual } from "./core";
import { factRecord } from "./vault";

const labels: Record<ExperienceField, string> = {
  organization: "Organization",
  title: "Role or title",
  startDate: "Start date",
  endDate: "End date",
};

const kinds: Record<ExperienceKind, string> = {
  employment: "Employment",
  project: "Project",
  education: "Education",
  research: "Research",
  volunteering: "Volunteering",
  other: "Other experience",
};

const protectedNumber =
  /\b[0-9]{3}-[0-9]{2}-[0-9]{4}\b|\b(?:[0-9][ -]?){13,19}\b/;

function factText(fact: Fact) {
  return fact.value.kind === "date"
    ? fact.value.value.date
    : String(fact.value.value);
}

function containsProtectedDetail(value: string) {
  const description = value.replace(/[^\p{Script=Latin}\p{N}\p{P}\s]/gu, " ");
  return (
    protectedNumber.test(value) || manual("experience detail " + description)
  );
}

function retireDetails(
  draft: Memory,
  experience: Experience,
  now: Date,
  field?: ExperienceField,
  keep?: string,
) {
  draft.facts = draft.facts.map((fact) =>
    fact.id !== keep &&
    fact.entityId === experience.id &&
    fact.state === "confirmed" &&
    (!field || fact.canonicalKey === experienceFactKey(field))
      ? {
          ...fact,
          state: "superseded",
          revision: fact.revision + 1,
          updatedAt: now.toISOString(),
        }
      : fact,
  );
}

export function ExperienceLibrary({
  memory,
  update,
}: {
  memory: Memory;
  update: (change: (draft: Memory) => void) => Promise<unknown>;
}) {
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<ExperienceField>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const records =
    memory.experiences?.filter((record) => !record.deletedAt) ?? [];
  const matches = query.trim()
    ? new Set(
        searchExperiences(
          memory.ownerId,
          records,
          memory.facts,
          new Date(),
          { kind: "library" },
          { text: query },
        ).map(({ id }) => id),
      )
    : undefined;
  const visibleRecords = matches
    ? records.filter(({ id }) => matches.has(id))
    : records;
  const selected =
    visibleRecords.find((record) => record.id === selectedId) ??
    visibleRecords[0];

  async function commit(change: (draft: Memory) => void, message: string) {
    if (busy) return false;
    setBusy(true);
    try {
      await update(change);
      setStatus(message);
      return true;
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : "Could not save the experience.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const kind = experienceKinds.find((item) => item === form.get("kind"));
    if (!kind) return;
    const record = createExperience(
      memory.ownerId,
      crypto.randomUUID(),
      kind,
      new Date(),
    );
    if (
      await commit((draft) => {
        draft.experiences = [...(draft.experiences ?? []), record];
      }, "Experience created. Its details are unknown.")
    ) {
      setQuery("");
      setSelectedId(record.id);
      setEditing(undefined);
    }
  }

  function editSelected(
    draft: Memory,
    change: (current: Experience) => Experience,
  ) {
    const current = draft.experiences?.find(
      (record) => record.id === selected?.id,
    );
    if (
      !current ||
      current.deletedAt ||
      current.revision !== selected?.revision
    ) {
      throw new Error("This experience changed. Review its current details.");
    }
    draft.experiences = draft.experiences?.map((record) =>
      record.id === current.id ? change(current) : record,
    );
  }

  async function saveField(field: ExperienceField, input: FormData | null) {
    if (
      await commit(
        (draft) => {
          const now = new Date();
          editSelected(draft, (record) => {
            const factId = input?.get("factId");
            let fact: Fact | null = null;
            if (typeof factId === "string") {
              fact = draft.facts.find((item) => item.id === factId) ?? null;
              if (
                !fact ||
                String(fact.revision) !== input?.get("factRevision") ||
                containsProtectedDetail(factText(fact))
              ) {
                throw new Error("Review the current fact before linking it.");
              }
            } else if (input) {
              const answer = String(input.get("answer") ?? "").trim();
              if (containsProtectedDetail(answer)) {
                throw new Error(
                  "Enter a detail without protected information.",
                );
              }
              const value = parseExperienceValue(field, answer);
              const scope =
                input.get("reuse") === "global"
                  ? { kind: "global" as const }
                  : { kind: "never" as const };
              fact = {
                ...factRecord(draft, labels[field], answer, scope, false),
                value,
                canonicalKey: experienceFactKey(field),
                entityId: record.id,
              };
              draft.facts.push(fact);
            }
            const updated = setExperienceField(record, field, fact, now);
            retireDetails(draft, record, now, field, fact?.id);
            return updated;
          });
        },
        input
          ? "Confirmed experience detail saved."
          : "Experience detail marked unknown.",
      )
    ) {
      setEditing(undefined);
    }
  }

  async function remove() {
    if (
      !window.confirm(
        "Delete this experience from the library? Imported documents and linked applicant facts stay in memory.",
      )
    )
      return;
    if (
      await commit((draft) => {
        const now = new Date();
        editSelected(draft, (record) => {
          retireDetails(draft, record, now);
          return {
            ...record,
            revision: record.revision + 1,
            updatedAt: now.toISOString(),
            deletedAt: now.toISOString(),
          };
        });
      }, "Experience deleted.")
    ) {
      setEditing(undefined);
    }
  }

  return (
    <details id="experience-library">
      <summary>Experience library</summary>
      <form onSubmit={(event) => void add(event)}>
        <label>
          Experience type{" "}
          <select name="kind">
            {experienceKinds.map((kind) => (
              <option key={kind} value={kind}>
                {kinds[kind]}
              </option>
            ))}
          </select>
        </label>
        <button disabled={busy}>Add experience</button>
      </form>
      {records.length > 0 && (
        <label>
          Search experience details{" "}
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setEditing(undefined);
            }}
          />
        </label>
      )}
      {records.length > 0 && !selected && (
        <p>No matching experience details.</p>
      )}
      {selected && (
        <>
          <label>
            Experience{" "}
            <select
              value={selected.id}
              onChange={(event) => {
                setSelectedId(event.target.value);
                setEditing(undefined);
              }}
            >
              {visibleRecords.map((record) => {
                const index = records.indexOf(record);
                const title = readExperienceField(
                  record,
                  "title",
                  memory.facts,
                  new Date(),
                  { kind: "library" },
                );
                return (
                  <option key={record.id} value={record.id}>
                    {kinds[record.kind]} {index + 1}
                    {title.status === "known"
                      ? " · " + factText(title.fact)
                      : ""}
                  </option>
                );
              })}
            </select>
          </label>
          {experienceFields.map((field) => {
            const detail = readExperienceField(
              selected,
              field,
              memory.facts,
              new Date(),
              { kind: "library" },
            );
            return (
              <article key={field}>
                <h3>{labels[field]}</h3>
                {detail.status === "known" ? (
                  <>
                    <p>{factText(detail.fact)}</p>
                    {detail.fact.sourceSpanIds.map((id) => {
                      const span = memory.spans.find(
                        (item) => item.id === id && !item.deletedAt,
                      );
                      const document =
                        span &&
                        memory.documents.find(
                          (item) =>
                            item.id === span.sourceId && !item.deletedAt,
                        );
                      return (
                        span &&
                        document && (
                          <blockquote key={id}>
                            {span.quote}
                            <cite>{document.title}</cite>
                          </blockquote>
                        )
                      );
                    })}
                  </>
                ) : (
                  <p>
                    {detail.status === "conflict"
                      ? "Conflicting facts. Review the evidence."
                      : "Unknown"}
                  </p>
                )}
                {editing === field ? (
                  <ExperienceFieldEditor
                    key={selected.id + ":" + selected.revision + ":" + field}
                    field={field}
                    choices={memory.facts.filter(
                      (fact) =>
                        isExperienceFieldFact(
                          selected,
                          field,
                          fact,
                          new Date(),
                        ) && !containsProtectedDetail(factText(fact)),
                    )}
                    busy={busy}
                    save={(data) => void saveField(field, data)}
                    close={() => setEditing(undefined)}
                  />
                ) : (
                  <button disabled={busy} onClick={() => setEditing(field)}>
                    Edit {labels[field].toLowerCase()}
                  </button>
                )}
              </article>
            );
          })}
          <button disabled={busy} onClick={() => void remove()}>
            Delete experience
          </button>
        </>
      )}
      <p role="status">{status}</p>
    </details>
  );
}

function ExperienceFieldEditor({
  field,
  choices,
  busy,
  save,
  close,
}: {
  field: ExperienceField;
  choices: readonly Fact[];
  busy: boolean;
  save: (data: FormData | null) => void;
  close: () => void;
}) {
  return (
    <fieldset disabled={busy}>
      <legend>{labels[field]}</legend>
      {choices.length > 0 && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const selected = choices.find(
              (fact) => fact.id === data.get("factId"),
            );
            if (!selected) return;
            data.set("factRevision", String(selected.revision));
            save(data);
          }}
        >
          <label>
            Confirmed fact{" "}
            <select name="factId" required defaultValue="">
              <option value="" disabled>
                Choose a fact
              </option>
              {choices.map((fact) => (
                <option key={fact.id} value={fact.id}>
                  {factText(fact)}
                </option>
              ))}
            </select>
          </label>
          <button>Link confirmed fact</button>
        </form>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save(new FormData(event.currentTarget));
        }}
      >
        <label>
          New confirmed value <input name="answer" required maxLength={2000} />
        </label>
        {(field === "startDate" || field === "endDate") && (
          <p>Use YYYY, YYYY-MM, or YYYY-MM-DD.</p>
        )}
        <label>
          Reuse{" "}
          <select name="reuse">
            <option value="never">Keep in this experience</option>
            <option value="global">Allow reuse in any application</option>
          </select>
        </label>
        <button>Confirm and save detail</button>
      </form>
      <button onClick={() => save(null)}>Mark unknown</button>{" "}
      <button onClick={close}>Cancel</button>
    </fieldset>
  );
}
