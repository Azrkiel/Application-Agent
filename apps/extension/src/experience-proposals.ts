import { readExperienceField } from "@application-agent/applicant";
import type { Fact } from "@application-agent/contracts";
import { eligibleFacts, type Memory } from "@application-agent/memory";
import {
  fitsField,
  key,
  manual,
  resolve,
  type Field,
  type Proposal,
} from "./core";
import type { PageScan } from "./page-client";
import { lookup } from "./vault";

const employmentFields = new Map<string, "title" | "organization">([
  ["employment job title", "title"],
  ["employment organization", "organization"],
]);

export function isEmploymentExperienceField(field: Field) {
  return employmentFields.has(key(field.label));
}

type ExperienceProposal =
  | { kind: "no-match" }
  | { kind: "abstain"; proposal: Proposal }
  | {
      kind: "resolved";
      proposal: Proposal;
      evidenceKey: string;
      sources: readonly { id: string; title: string; quote: string }[];
    };

function confirmSources(memory: Memory, fact: Fact, detail: string) {
  const revisions: [string, number, string, number][] = [];
  const sources: { id: string; title: string; quote: string }[] = [];
  for (const id of new Set(fact.sourceSpanIds)) {
    const span = memory.spans.find((item) => item.id === id);
    const source = memory.documents.find((item) => item.id === span?.sourceId);
    if (
      !span ||
      !source ||
      span.ownerId !== memory.ownerId ||
      source.ownerId !== memory.ownerId ||
      span.deletedAt ||
      source.deletedAt ||
      source.kind !== "resume" ||
      source.revision !== span.sourceRevision ||
      source.text.slice(span.start, span.end) !== span.quote
    ) {
      return;
    }
    if (span.quote === detail) {
      sources.push({ id: span.id, title: source.title, quote: span.quote });
    }
    revisions.push([span.id, span.revision, source.id, source.revision]);
  }
  // A directly confirmed fact can be source-free. A résumé fact needs a
  // literal excerpt for the complete detail, including any qualifier.
  if (revisions.length === 0 || sources.length) return { revisions, sources };
}

function controlValue(field: Field, detail: string) {
  if (field.maxLength !== null && detail.length > field.maxLength) return;
  if (field.type === "select-one") {
    const options = field.options.filter(
      ({ label, value }) => label === detail && value.trim(),
    );
    if (options.length === 1) return options[0].value;
  } else if (field.type === "text" || field.type === "textarea") {
    if (!field.options.length && !/[\r\n]/.test(detail)) return detail;
  }
}

export function resolveExperienceProposal(
  field: Field,
  memory: Memory,
  page: PageScan | null,
  now = new Date(),
): ExperienceProposal {
  const fieldKey = key(field.label);
  const detail = employmentFields.get(fieldKey);
  if (!detail) return { kind: "no-match" };

  const linked = (memory.experiences ?? []).filter(
    (record) =>
      record.ownerId === memory.ownerId &&
      record.kind === "employment" &&
      !record.deletedAt &&
      record.fields[detail],
  );
  if (linked.length === 0) return { kind: "no-match" };

  const baseline = resolve(field, [], "");
  if (baseline.status !== "unknown") {
    return { kind: "abstain", proposal: baseline };
  }
  const abstain = (reason: string): ExperienceProposal => ({
    kind: "abstain",
    proposal: { ...baseline, reason },
  });
  const unlinked = `Link a current confirmed employment ${detail} in the experience library.`;
  const conflict = `Confirmed employment ${detail}s conflict. Review the linked details.`;
  if (!page) return abstain(unlinked);

  const context = lookup(page, field.label);
  const facts = eligibleFacts(memory, context, now);
  const readings = linked.map((record) => ({
    record,
    reading: readExperienceField(record, detail, facts, now, {
      kind: "reuse",
      ...context,
    }),
  }));
  if (readings.some(({ reading }) => reading.status === "conflict")) {
    return abstain(conflict);
  }
  if (readings.some(({ reading }) => reading.status === "stale")) {
    return abstain(unlinked);
  }

  const current = readings.filter(({ reading }) => reading.status === "known");
  if (current.length === 0) return abstain(unlinked);
  if (current.length !== 1) {
    return abstain(
      `More than one employment record has a confirmed ${detail}. Confirm which role this field asks about.`,
    );
  }
  const { record, reading } = current[0];
  if (
    reading.status !== "known" ||
    reading.value.kind !== "text" ||
    manual(reading.fact.canonicalKey)
  ) {
    return abstain(unlinked);
  }
  const { fact } = reading;
  const factValue = reading.value.value;
  if (
    facts.some(
      (item) =>
        key(item.canonicalKey) === fieldKey &&
        (item.value.kind !== "text" || item.value.value !== factValue),
    )
  ) {
    return abstain(conflict);
  }
  const evidence = confirmSources(memory, fact, factValue);
  if (!evidence) {
    return abstain(
      `Review the linked ${detail} and its résumé excerpt before reuse.`,
    );
  }
  const value = controlValue(field, factValue);
  if (!value || !fitsField(field, value)) {
    return abstain(
      `The confirmed employment ${detail} does not fit this field.`,
    );
  }
  return {
    kind: "resolved",
    proposal: {
      id: field.id,
      status: "verified",
      reason: "Matched a confirmed employment detail.",
      value,
      evidence: [fact.id],
    },
    evidenceKey: JSON.stringify([
      memory.ownerId,
      page.scope,
      record.id,
      record.revision,
      fact.id,
      fact.revision,
      fact.confirmationId,
      evidence.revisions,
    ]),
    sources: evidence.sources,
  };
}
