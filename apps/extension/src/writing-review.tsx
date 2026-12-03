import { useState } from "react";
import type { DraftPacket, DraftResponse } from "@application-agent/agent-core";

export function WritingRevision({
  packet,
  initial,
  onReview,
  onEdit,
}: {
  packet: DraftPacket;
  initial: DraftResponse["evidence"];
  onReview: (revision: DraftResponse) => void;
  onEdit: () => void;
}) {
  const [selected, setSelected] = useState(initial.map(({ factId }) => factId));
  const byId = new Map(packet.evidence.map((item) => [item.factId, item]));
  const picked = selected.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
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
      <button
        type="button"
        disabled={!picked.length}
        onClick={() =>
          onReview({
            fieldId: packet.field.fieldId,
            evidence: picked,
            value: picked.map(({ quote }) => quote).join("\n\n"),
            question: null,
          })
        }
      >
        Validate revision and review exact text
      </button>
    </details>
  );
}
