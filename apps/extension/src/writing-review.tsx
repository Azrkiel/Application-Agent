import { useState } from "react";
import {
  wordCount,
  type DraftPacket,
  type DraftResponse,
  type validateDraft,
} from "@application-agent/agent-core";

export function WritingRevision({
  packet,
  initial,
  limits,
  validatePreview,
  onReview,
  onEdit,
}: {
  packet: DraftPacket;
  initial: DraftResponse["evidence"];
  limits: NonNullable<Parameters<typeof validateDraft>[3]>;
  validatePreview: (revision: DraftResponse) => void;
  onReview: (revision: DraftResponse) => void;
  onEdit: () => void;
}) {
  const [selected, setSelected] = useState(initial.map(({ factId }) => factId));
  const byId = new Map(packet.evidence.map((item) => [item.factId, item]));
  const picked = selected.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
  const value = picked.map(({ quote }) => quote).join("\n\n");
  const revision: DraftResponse = {
    fieldId: packet.field.fieldId,
    evidence: picked,
    value,
    question: null,
  };
  let issue: string | undefined;
  if (picked.length) {
    try {
      validatePreview(revision);
    } catch (error) {
      issue =
        (error instanceof Error && error.message) ||
        "The revision could not be validated.";
    }
  } else {
    issue = "Select at least one excerpt.";
  }
  function move(index: number, delta: number) {
    onEdit();
    setSelected((before) => {
      const next = [...before];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }
  return (
    <details>
      <summary>Revise with confirmed excerpts</summary>
      <fieldset>
        <legend>Available evidence</legend>
        {packet.evidence.map((item) => (
          <label key={item.factId}>
            <input
              type="checkbox"
              checked={selected.includes(item.factId)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                onEdit();
                setSelected((before) =>
                  checked
                    ? [...before, item.factId]
                    : before.filter((id) => id !== item.factId),
                );
              }}
            />{" "}
            {item.quote}
          </label>
        ))}
      </fieldset>
      <ol>
        {picked.map((item, index) => (
          <li key={item.factId}>
            <p>{item.quote}</p>
            <button
              type="button"
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              Move excerpt {index + 1} earlier
            </button>
            <button
              type="button"
              disabled={index === picked.length - 1}
              onClick={() => move(index, 1)}
            >
              Move excerpt {index + 1} later
            </button>
          </li>
        ))}
      </ol>
      <h3>Revision preview</h3>
      {value && <p className="revision-preview">{value}</p>}
      <p role="status">
        {wordCount(value)}
        {limits.words === undefined ? "" : ` of ${limits.words}`} words ·{" "}
        {value.length}
        {limits.characters === undefined ? "" : ` of ${limits.characters}`}{" "}
        characters
        {issue && <>. {issue}</>}
      </p>
      <button
        type="button"
        disabled={issue !== undefined}
        onClick={() => onReview(revision)}
      >
        Validate revision and review exact text
      </button>
    </details>
  );
}
