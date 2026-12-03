import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { Fact, Scope, SourceDocument } from "@application-agent/contracts";
import {
  MemoryDatabase,
  MemoryConflict,
  MemorySession,
  eligibleFacts,
  type Memory,
  type ReconciliationDifference,
} from "@application-agent/memory";
import {
  isApplicationMotivation,
  isApplicationScoped,
} from "@application-agent/agent-core";
import { key, manual, type Profile, type SourceKind } from "./core";
import { applicationScope, type PageScan } from "./page-client";

const database = new MemoryDatabase();
const lockAfter = 10 * 60 * 1000;
const maxBackup = 64 * 1024 * 1024;
type RestorePreview = Awaited<ReturnType<MemoryDatabase["previewRestore"]>>;
type Reconciliation = Awaited<
  ReturnType<RestorePreview["previewReconciliation"]>
>;

const recordLabels = {
  facts: "Fact",
  documents: "Source document",
  spans: "Evidence span",
  interview: "Interview decisions",
  stories: "Story",
  experiences: "Experience",
  writingArtifacts: "Written response",
};

function RecordVersion({
  label,
  entry,
}: {
  label: string;
  entry: ReconciliationDifference["current"];
}) {
  const [expanded, setExpanded] = useState(false);
  if (!entry) return <p>{label} version is absent.</p>;
  const { record } = entry;
  let summary: string;
  switch (entry.kind) {
    case "facts": {
      const fact = entry.record;
      const scope =
        "id" in fact.scope
          ? `${fact.scope.kind} (${fact.scope.id})`
          : fact.scope.kind;
      const value =
        fact.value.kind === "date"
          ? fact.value.value.date
          : String(fact.value.value);
      summary = `${fact.deletedAt ? "Deleted" : fact.state} · ${value} · scope ${scope} · sharing ${fact.sharingConsent ? "allowed" : "off"}`;
      break;
    }
    case "documents":
      summary = entry.record.title;
      break;
    case "spans":
      summary = entry.record.quote;
      break;
    case "interview":
      summary = `${entry.record.decisions.length} recorded decisions`;
      break;
    case "stories":
      summary = Object.keys(entry.record.parts).join(", ") || "Empty story";
      break;
    case "experiences":
      summary = entry.record.deletedAt
        ? "Deleted experience"
        : entry.record.kind;
      break;
    case "writingArtifacts":
      summary = entry.record.question;
      break;
  }
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary style={{ overflowWrap: "anywhere" }}>
        {label} version
        {"revision" in record ? ` (revision ${record.revision})` : ""} ·{" "}
        {summary}
      </summary>
      {expanded && (
        <p style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
          {JSON.stringify(
            record,
            (key, value: unknown) => (key === "rawRef" ? undefined : value),
            2,
          )}
        </p>
      )}
    </details>
  );
}

function ReconciliationChoices({
  reconciliation,
  onCommit,
  onCancel,
}: {
  reconciliation: Reconciliation;
  onCommit: (keys: string[]) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState(new Set<string>());
  return (
    <>
      <h2>Reconcile vault records</h2>
      <p>
        Current vault revision {reconciliation.currentRevision}, backup revision{" "}
        {reconciliation.backupRevision}. Choose the backup versions you want to
        use. Backup-only records may include records you previously deleted.
      </p>
      {reconciliation.differences.length === 0 && (
        <p>Both versions contain the same records.</p>
      )}
      {reconciliation.differences.map((difference) => {
        const entry = difference.current ?? difference.backup;
        if (!entry) return null;
        const title =
          entry.kind === "facts"
            ? entry.record.canonicalKey
            : recordLabels[entry.kind];
        return (
          <fieldset key={difference.key}>
            <legend>{title}</legend>
            <RecordVersion label="Current" entry={difference.current} />
            <RecordVersion label="Backup" entry={difference.backup} />
            {difference.unavailableReason ? (
              <p>{difference.unavailableReason}</p>
            ) : (
              <label>
                <input
                  type="checkbox"
                  checked={selected.has(difference.key)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setSelected((keys) => {
                      const next = new Set(keys);
                      if (checked) next.add(difference.key);
                      else next.delete(difference.key);
                      return next;
                    });
                  }}
                />
                Use backup version
              </label>
            )}
          </fieldset>
        );
      })}
      <button
        type="button"
        disabled={!selected.size}
        onClick={() => onCommit([...selected])}
      >
        Confirm reconciliation
      </button>
      <button type="button" onClick={onCancel}>
        Cancel reconciliation
      </button>
    </>
  );
}

export function VaultGate({
  children,
}: {
  children: (session: MemorySession, lock: () => void) => ReactNode;
}) {
  const [owners, setOwners] = useState<string[] | null>(null);
  const [session, setSession] = useState<MemorySession>();
  const [preview, setPreview] = useState<RestorePreview>();
  const [reconciliation, setReconciliation] = useState<Reconciliation>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void database
      .listOwners()
      .then(setOwners)
      .catch((error: unknown) => setStatus(String(error)));
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    let timeout: number;
    const renew = () => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        session.lock();
        setSession(undefined);
        setStatus("Memory locked after 10 minutes of inactivity.");
        void database
          .listOwners()
          .then(setOwners)
          .catch((error: unknown) => setStatus(String(error)));
      }, lockAfter);
    };
    const signals = ["pointerdown", "keydown"] as const;
    signals.forEach((name) => window.addEventListener(name, renew));
    renew();
    return () => {
      window.clearTimeout(timeout);
      signals.forEach((name) => window.removeEventListener(name, renew));
      session.lock();
    };
  }, [session]);

  useEffect(() => {
    if (!reconciliation) return;
    let timeout: number;
    const renew = () => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        setReconciliation(undefined);
        setPreview(undefined);
        setStatus("Reconciliation locked after 10 minutes of inactivity.");
      }, lockAfter);
    };
    const signals = ["pointerdown", "keydown"] as const;
    signals.forEach((name) => window.addEventListener(name, renew));
    renew();
    return () => {
      window.clearTimeout(timeout);
      signals.forEach((name) => window.removeEventListener(name, renew));
      reconciliation.cancel();
    };
  }, [reconciliation]);

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    try {
      await action();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  function access(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    form.reset();
    void perform(async () => {
      if (!owners) return;
      const secret = String(data.get("passphrase"));
      if (!owners.length && secret !== data.get("confirmPassphrase")) {
        throw Error("Passphrases do not match.");
      }
      const owner = data.get("owner");
      const unlocked =
        typeof owner === "string"
          ? await database.openVault(owner, secret)
          : await database.create(secret);
      if (mounted.current) setSession(unlocked);
      else unlocked.lock();
      setPreview(undefined);
      setReconciliation(undefined);
    });
  }

  function inspectBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    form.reset();
    void perform(async () => {
      setPreview(undefined);
      setReconciliation(undefined);
      const file = data.get("backup");
      if (!(file instanceof File) || !file.size || file.size > maxBackup) {
        throw Error("Choose an encrypted backup under 64 MB.");
      }
      const result = await database.previewRestore(
        await file.text(),
        String(data.get("passphrase")),
      );
      setPreview(result);
    });
  }

  function inspectReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;
    const form = event.currentTarget;
    const passphrase = String(new FormData(form).get("currentPassphrase"));
    form.reset();
    void perform(async () => {
      const result = await preview.previewReconciliation(passphrase);
      if (mounted.current) setReconciliation(result);
      else result.cancel();
    });
  }

  function commitReconciliation(keys: string[]) {
    if (!reconciliation) return;
    void perform(async () => {
      try {
        const unlocked = await reconciliation.commit(keys);
        if (mounted.current) setSession(unlocked);
        else unlocked.lock();
        setPreview(undefined);
        setReconciliation(undefined);
      } catch (error) {
        if (error instanceof MemoryConflict) setReconciliation(undefined);
        throw error;
      }
    });
  }

  function lock() {
    session?.lock();
    setSession(undefined);
    setPreview(undefined);
    void database
      .listOwners()
      .then(setOwners)
      .catch((error: unknown) => setStatus(String(error)));
  }

  if (session) return children(session, lock);

  return (
    <>
      <header>
        <h1>Application Agent</h1>
      </header>
      <main>
        <p id="status" role="status">
          {status ||
            (owners
              ? "Local memory is encrypted."
              : "Inspecting local memory…")}
        </p>
        {owners && (
          <fieldset className="panel-controls" disabled={busy}>
            <form onSubmit={access}>
              {owners.length > 0 && (
                <label>
                  Vault
                  <select name="owner">
                    {owners.map((owner, index) => (
                      <option key={owner} value={owner}>
                        Memory vault {index + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Passphrase
                <input
                  name="passphrase"
                  type="password"
                  minLength={12}
                  required
                  autoComplete={
                    owners.length ? "current-password" : "new-password"
                  }
                />
              </label>
              {!owners.length && (
                <label>
                  Confirm passphrase
                  <input
                    name="confirmPassphrase"
                    type="password"
                    minLength={12}
                    required
                    autoComplete="new-password"
                  />
                </label>
              )}
              <button>
                {owners.length ? "Unlock memory" : "Create encrypted memory"}
              </button>
            </form>
            <details>
              <summary>Restore encrypted backup</summary>
              <form onSubmit={inspectBackup}>
                <label>
                  Encrypted backup
                  <input
                    type="file"
                    name="backup"
                    accept=".json,application/json"
                    required
                  />
                </label>
                <label>
                  Backup passphrase
                  <input
                    type="password"
                    name="passphrase"
                    minLength={12}
                    required
                  />
                </label>
                <button>Preview backup</button>
              </form>
              {preview && (
                <>
                  <p>
                    {preview.facts} facts and {preview.documents} documents.
                  </p>
                  {preview.exists && (
                    <p>
                      This backup belongs to an existing vault. Review
                      individual records for reconciliation or restore it as a
                      separate copy.
                    </p>
                  )}
                  <button
                    onClick={() =>
                      void perform(async () => {
                        const unlocked = await (preview.exists
                          ? preview.restoreAsCopy()
                          : preview.restore());
                        if (mounted.current) setSession(unlocked);
                        else unlocked.lock();
                        setPreview(undefined);
                        setReconciliation(undefined);
                      })
                    }
                  >
                    {preview.exists
                      ? "Restore as separate copy"
                      : "Restore this vault"}
                  </button>
                  <button
                    onClick={() => {
                      setPreview(undefined);
                      setReconciliation(undefined);
                    }}
                  >
                    Cancel preview
                  </button>
                  {preview.exists &&
                    (reconciliation ? (
                      <ReconciliationChoices
                        reconciliation={reconciliation}
                        onCommit={commitReconciliation}
                        onCancel={() => setReconciliation(undefined)}
                      />
                    ) : (
                      <form onSubmit={inspectReconciliation}>
                        <label>
                          Current vault passphrase
                          <input
                            name="currentPassphrase"
                            type="password"
                            minLength={12}
                            required
                            autoComplete="current-password"
                          />
                        </label>
                        <button>Review reconciliation</button>
                      </form>
                    ))}
                </>
              )}
            </details>
          </fieldset>
        )}
      </main>
    </>
  );
}

// Derive a stable RFC 9562 version 8 UUID from the complete URL hash.
export function applicationId(scope: string | undefined) {
  const hash = scope?.split(":").at(-1);
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return undefined;
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function scopeId(scope: string) {
  const id = applicationId(scope);
  if (!id) throw Error("Invalid application scope.");
  return id;
}

export function employerScope(url: string) {
  const { hostname, pathname } = new URL(url);
  const boards = new Map([
    ["boards.greenhouse.io", "greenhouse"],
    ["job-boards.greenhouse.io", "greenhouse"],
    ["jobs.lever.co", "lever"],
    ["jobs.eu.lever.co", "lever-eu"],
    ["jobs.ashbyhq.com", "ashby"],
  ]);
  const board = boards.get(hostname);
  const slug = pathname.split("/")[1];
  if (
    board &&
    slug &&
    /^[a-z0-9][a-z0-9_-]*$/i.test(slug) &&
    !["embed", "jobs", "apply", "job_app"].includes(slug.toLowerCase())
  ) {
    return board + ":" + slug.toLowerCase();
  }
  if (/^[a-z0-9-]+\.wd[0-9]+\.myworkdayjobs\.com$/.test(hostname)) {
    return "workday:" + hostname;
  }
  return undefined;
}

export function lookup(page: PageScan | null, question = "") {
  if (!page) return {};
  const application = scopeId(page.scope);
  return {
    employer: employerScope(page.url),
    application,
    question: `${page.scope}:${key(question)}`,
  };
}

export function selectScope(
  kind: string,
  page: PageScan | null,
  question: string,
): Scope {
  if (kind === "global" || kind === "never") return { kind };
  const context = lookup(page, question);
  if (kind !== "employer" && kind !== "application" && kind !== "question") {
    throw Error("Choose a reuse scope.");
  }
  const id = context[kind];
  if (!id) throw Error("Scan an application before saving to this scope.");
  return { kind, id };
}

export function factRecord(
  memory: Memory,
  question: string,
  answer: string,
  scope: Scope,
  sharingConsent: boolean,
  validUntil?: string,
): Fact {
  if (!question.trim() || !answer.trim() || manual(question)) {
    throw Error("Missing or manual-only fact.");
  }
  if (
    isApplicationMotivation(question) &&
    scope.kind !== "never" &&
    !isApplicationScoped(scope)
  ) {
    throw Error(
      "Save motivation answers for this application or question only.",
    );
  }
  const time = new Date().toISOString();
  return {
    schemaVersion: 1,
    ownerId: memory.ownerId,
    id: crypto.randomUUID(),
    canonicalKey: key(question),
    scope,
    sensitivity: "ordinary",
    state: "confirmed",
    value: { kind: "text", value: answer.trim() },
    sharingConsent,
    confirmationId: crypto.randomUUID(),
    sourceSpanIds: [],
    revision: 1,
    createdAt: time,
    updatedAt: time,
    validUntil,
  };
}

export function matchingFacts(
  memory: Memory,
  page: PageScan | null,
  question: string,
): Profile["facts"] {
  return eligibleFacts(memory, lookup(page, question)).flatMap((fact) =>
    fact.state === "confirmed" &&
    fact.value.kind === "text" &&
    !manual(fact.canonicalKey) &&
    (!(
      isApplicationMotivation(fact.canonicalKey) ||
      isApplicationMotivation(question)
    ) ||
      isApplicationScoped(fact.scope))
      ? [
          {
            id: fact.id,
            question: fact.canonicalKey,
            answer: fact.value.value,
            scope: "global",
            confirmed: true as const,
          },
        ]
      : [],
  );
}

export async function sourceRecord(
  memory: Memory,
  kind: SourceKind,
  title: string,
  text: string,
): Promise<SourceDocument> {
  const hash = await applicationScope(text);
  const time = new Date().toISOString();
  const id = crypto.randomUUID();
  return {
    schemaVersion: 1,
    id,
    ownerId: memory.ownerId,
    kind,
    title,
    text,
    contentHash: hash.replace("application:v1:", ""),
    parserVersion: "paste-v1",
    rawRef: id,
    importedAt: time,
    createdAt: time,
    updatedAt: time,
    revision: 1,
    sharingConsent: false,
  };
}

export async function legacyRecords(memory: Memory, profile: Profile) {
  const facts = await Promise.all(
    profile.facts.map(async (fact) => {
      let scope: Scope = { kind: "never" };
      if (/^application:v1:[a-f0-9]{64}$/.test(fact.scope)) {
        scope = { kind: "application", id: scopeId(fact.scope) };
      } else if (
        fact.scope === "global" &&
        !isApplicationMotivation(fact.question)
      ) {
        scope = { kind: "global" };
      }
      const record = factRecord(
        memory,
        fact.question,
        fact.answer,
        scope,
        false,
      );
      record.id = scopeId(
        await applicationScope("legacy-fact:" + memory.ownerId + ":" + fact.id),
      );
      return record;
    }),
  );
  const documents = await Promise.all(
    profile.documents.map(async (source) => {
      const record = await sourceRecord(
        memory,
        source.kind,
        source.title.trim() || "Imported source",
        source.text,
      );
      record.id = scopeId(
        await applicationScope(
          "legacy-source:" + memory.ownerId + ":" + source.id,
        ),
      );
      record.rawRef = record.id;
      return record;
    }),
  );
  return { facts, documents };
}
