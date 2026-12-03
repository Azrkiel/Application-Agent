import { useState, type FormEvent } from "react";
import {
  isApplicationMotivation,
  isApplicationScoped,
} from "@application-agent/agent-core";
import type { Fact, Scope } from "@application-agent/contracts";
import type { Memory } from "@application-agent/memory";
import { manual } from "./core";
import type { PageScan } from "./page-client";
import { lookup, selectScope } from "./vault";

export function reviseFactScope(draft: Memory, reviewed: Fact, scope: Scope) {
  const index = draft.facts.findIndex((fact) => fact.id === reviewed.id);
  const current = draft.facts[index];
  if (
    !current ||
    current.ownerId !== draft.ownerId ||
    reviewed.ownerId !== current.ownerId ||
    current.revision !== reviewed.revision ||
    current.state !== "confirmed" ||
    current.deletedAt ||
    current.sensitivity !== "ordinary" ||
    manual(current.canonicalKey)
  ) {
    throw Error("This confirmed fact changed. Review it before editing reuse.");
  }
  if (
    isApplicationMotivation(current.canonicalKey) &&
    scope.kind !== "never" &&
    !isApplicationScoped(scope)
  ) {
    throw Error(
      "Save motivation answers for this application or question only.",
    );
  }
  draft.facts[index] = {
    ...current,
    scope,
    sharingConsent: scope.kind === "never" ? false : current.sharingConsent,
    revision: current.revision + 1,
    updatedAt: new Date().toISOString(),
  };
}

export function FactReuseEditor({
  fact,
  page,
  assertCurrent,
  update,
}: {
  fact: Fact;
  page: PageScan | null;
  assertCurrent: () => Promise<unknown>;
  update: (change: (draft: Memory) => void) => Promise<unknown>;
}) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState("keep");
  if (
    fact.state !== "confirmed" ||
    fact.sensitivity !== "ordinary" ||
    manual(fact.canonicalKey)
  )
    return null;

  const context = lookup(page, fact.canonicalKey);
  const applicationOnly = isApplicationMotivation(fact.canonicalKey);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || choice === "keep") return;
    setBusy(true);
    try {
      const scope = selectScope(choice, page, fact.canonicalKey);
      if (scope.kind !== "global" && scope.kind !== "never")
        await assertCurrent();
      if (JSON.stringify(scope) === JSON.stringify(fact.scope)) {
        setStatus("This fact already uses the selected scope.");
        return;
      }
      await update((draft) => reviseFactScope(draft, fact, scope));
      setChoice("keep");
      setStatus("Reuse scope updated. Linked details may need review.");
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Could not update reuse.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)}>
      <label>
        Change reuse scope{" "}
        <select
          value={choice}
          onChange={(event) => setChoice(event.target.value)}
        >
          <option value="keep">Keep saved scope</option>
          <option value="never">Never reuse</option>
          {!applicationOnly && <option value="global">All applications</option>}
          {!applicationOnly && context.employer && (
            <option value="employer">Current employer only</option>
          )}
          {context.application && (
            <option value="application">Current application only</option>
          )}
          {context.question && (
            <option value="question">
              This question on the current application
            </option>
          )}
        </select>
      </label>
      <button disabled={busy || choice === "keep"}>Confirm reuse change</button>
      <p role="status">{status}</p>
    </form>
  );
}
