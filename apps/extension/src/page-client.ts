import type { Field, Proposal } from "./core";

type Scan = { scanId: string; sessionId: string; url: string; fields: Field[] };
export type PageScan = Omit<Scan, "sessionId"> & {
  tabId: number;
  documentId: string;
  scope: string;
};
type Result = { ok: boolean; reason: string };
type ChildFrame = { documentId: string; frameId: number };
type FieldTarget = ChildFrame & { scanId: string; fieldId: string };
type Children = {
  targets: Map<string, FieldTarget>;
  observed: Map<string, string | undefined>;
};
const childFrames = new WeakMap<PageScan, Children>();
const sessionIds = new WeakMap<PageScan, string>();

export function applicationSessionKey(page: PageScan | null) {
  return page ? (sessionIds.get(page) ?? page.scanId) : "unscanned";
}

export function isSameApplicationSession(
  previous: PageScan | null,
  next: PageScan,
): previous is PageScan {
  return (
    previous !== null &&
    previous.documentId === next.documentId &&
    previous.tabId === next.tabId &&
    previous.scope === next.scope &&
    applicationSessionKey(previous) === applicationSessionKey(next)
  );
}

export type PageBridge = {
  scan(): Scan;
  isCurrent(expectedScanId: string): boolean;
  isDirty(expectedScanId: string, settleMs?: number): boolean;
  fill(scanId: string, fieldId: string, value: string): Result;
};

declare global {
  var applicationAgentStarter: PageBridge | undefined;
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw Error("No active tab.");
  return { id: tab.id, url: tab.url };
}

export async function assertCurrentPage(page: PageScan) {
  const tab = await activeTab();
  if (tab.id !== page.tabId || tab.url !== page.url) {
    throw Error("Return to the original application and rescan.");
  }
  const [top] = await chrome.scripting.executeScript({
    target: { tabId: page.tabId, documentIds: [page.documentId] },
    func: useFrame,
    args: [page.url, { kind: "current", scanId: page.scanId }],
  });
  if (
    top?.frameId !== 0 ||
    top.documentId !== page.documentId ||
    top.result !== true
  )
    throw Error("The application changed. Scan the current page.");
}

function useFrame(
  topUrl: string,
  action:
    | { kind: "probe" }
    | { kind: "scan" }
    | { kind: "current"; scanId: string }
    | { kind: "dirty"; scanId: string; settleMs: number }
    | {
        kind: "fill";
        scanId: string;
        topScanId: string;
        fieldId: string;
        value: string;
      },
) {
  try {
    const top = window.top;
    if (!top || top.location.href !== topUrl) return;
    const origin = top.location.origin;
    if (top !== window) {
      for (let frame: Window = window; frame !== top; frame = frame.parent) {
        const host = frame.frameElement;
        if (
          frame.location.origin !== origin ||
          !host ||
          host.getBoundingClientRect().width <= 1 ||
          host.getBoundingClientRect().height <= 1
        )
          return;
        for (let element: Element | null = host; element; ) {
          const style =
            element.ownerDocument.defaultView?.getComputedStyle(element);
          if (
            !style ||
            style.visibility !== "visible" ||
            style.opacity === "0" ||
            element.matches("[hidden], [inert], [aria-hidden='true' i]")
          )
            return;
          const root = element.getRootNode();
          element =
            element.assignedSlot ??
            element.parentElement ??
            (root.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in root
              ? (root as ShadowRoot).host
              : null);
        }
      }
    } else if (action.kind === "probe") return;
    if (action.kind === "probe") return true;
    if (action.kind === "scan")
      return globalThis.applicationAgentStarter?.scan();
    if (action.kind === "current")
      return globalThis.applicationAgentStarter?.isCurrent(action.scanId);
    if (action.kind === "dirty")
      return globalThis.applicationAgentStarter?.isDirty(
        action.scanId,
        action.settleMs,
      );
    if (
      !(top as Window & typeof globalThis).applicationAgentStarter?.isCurrent(
        action.topScanId,
      )
    )
      return;
    return globalThis.applicationAgentStarter?.fill(
      action.scanId,
      action.fieldId,
      action.value,
    );
  } catch {
    // A foreign or sandboxed frame can deny access to its ancestors.
    return;
  }
}

async function eligibleChildren(
  tabId: number,
  url: string,
): Promise<ChildFrame[]> {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: useFrame,
      args: [url, { kind: "probe" }],
    });
    return frames.flatMap(({ result, documentId, frameId }) =>
      result === true && documentId && frameId !== 0
        ? [{ documentId, frameId }]
        : [],
    );
  } catch {
    // Chrome can reject all-frame injections if a frame is inaccessible.
    return [];
  }
}

async function scanChildren(page: PageScan) {
  const targets = new Map<string, FieldTarget>();
  const observed = new Map<string, string | undefined>();
  for (const frame of await eligibleChildren(page.tabId, page.url)) {
    observed.set(frame.documentId, undefined);
    const target = { tabId: page.tabId, documentIds: [frame.documentId] };
    try {
      await chrome.scripting.executeScript({ target, files: ["page.js"] });
      const [injection] = await chrome.scripting.executeScript({
        target,
        func: useFrame,
        args: [page.url, { kind: "scan" }],
      });
      const child = injection?.result;
      if (
        !child ||
        typeof child !== "object" ||
        !("fields" in child) ||
        injection.documentId !== frame.documentId ||
        injection.frameId !== frame.frameId
      )
        continue;
      observed.set(frame.documentId, child.scanId);
      for (const field of child.fields) {
        const id = "frame-" + frame.frameId + "-" + field.id;
        targets.set(id, {
          documentId: frame.documentId,
          frameId: frame.frameId,
          scanId: child.scanId,
          fieldId: field.id,
        });
        page.fields.push({ ...field, id });
      }
    } catch {
      // Frames can navigate while a scan is running. Keep the available fields.
    }
  }
  childFrames.set(page, { targets, observed });
}

export async function scanPage(previous?: PageScan): Promise<PageScan> {
  const tab = await activeTab();
  if (!tab.url)
    throw Error(
      "Click the Application Agent toolbar icon on this tab, then scan.",
    );
  if (previous && tab.id !== previous.tabId)
    throw Error("Application changed. Scan the current page.");

  // Automatic scans reuse only the bridge in the already granted document.
  // Even a same-URL reload needs a fresh explicit scan.
  let documentId = previous?.documentId;
  if (!documentId) {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      files: ["page.js"],
    });
    if (injection?.frameId !== 0 || !injection.documentId)
      throw Error("Could not reach the active application document.");
    documentId = injection.documentId;
  }
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id, documentIds: [documentId] },
    func: useFrame,
    args: [tab.url, { kind: "scan" }],
  });
  const scan = result?.result;
  if (
    !scan ||
    typeof scan !== "object" ||
    !("fields" in scan) ||
    result.documentId !== documentId ||
    result.frameId !== 0
  )
    throw Error("Could not scan this application.");
  const scope = await applicationScope(scan.url);
  const { sessionId, ...snapshot } = scan;
  const page = {
    ...snapshot,
    tabId: tab.id,
    documentId,
    scope,
  };
  sessionIds.set(page, sessionId);
  await scanChildren(page);
  await assertCurrentPage(page);
  return page;
}

export async function scanHasChanges(page: PageScan) {
  // Mutations must settle before refreshing, so a burst produces one scan.
  const settleMs = 250;
  const observed = childFrames.get(page)?.observed ?? new Map();
  const targets = new Map([[page.documentId, page.scanId], ...observed]);
  try {
    const tab = await activeTab();
    if (tab.id !== page.tabId || tab.url !== page.url) return true;
    for (const [documentId, scanId] of targets) {
      if (!scanId) continue;
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: page.tabId, documentIds: [documentId] },
        func: useFrame,
        args: [page.url, { kind: "dirty", scanId, settleMs }],
      });
      if (frame?.result !== false) return true;
    }
    const frames = await eligibleChildren(page.tabId, page.url);
    return (
      frames.length !== observed.size ||
      frames.some(({ documentId }) => !observed.has(documentId))
    );
  } catch {
    return true;
  }
}

export async function fillApproved(
  page: PageScan,
  proposals: Proposal[],
  memoryIsCurrent: (proposal: Proposal) => Promise<boolean>,
) {
  let count = 0;
  let firstFailure: string | undefined;
  for (const proposal of proposals) {
    if (proposal.status !== "verified" && proposal.status !== "draft") {
      firstFailure ??= "Only reviewed, verified answers can be filled.";
      continue;
    }
    try {
      if (!(await memoryIsCurrent(proposal))) {
        firstFailure ??= "Applicant memory changed. Review the answers again.";
        break;
      }
      await assertCurrentPage(page);
      const frame = childFrames.get(page)?.targets.get(proposal.id);
      const documentId = frame?.documentId ?? page.documentId;
      const [injection] = await chrome.scripting.executeScript({
        target: {
          tabId: page.tabId,
          documentIds: [documentId],
        },
        func: useFrame,
        args: [
          page.url,
          {
            kind: "fill",
            scanId: frame?.scanId ?? page.scanId,
            topScanId: page.scanId,
            fieldId: frame?.fieldId ?? proposal.id,
            value: proposal.value,
          },
        ],
      });
      const result = injection?.result;
      if (
        injection?.documentId === documentId &&
        injection.frameId === (frame?.frameId ?? 0) &&
        result &&
        typeof result === "object" &&
        "ok" in result
      ) {
        if (result.ok) count++;
        else firstFailure ??= result.reason;
      } else firstFailure ??= "Rescan the page.";
    } catch {
      firstFailure ??= "Could not reach the scanned document. Rescan the page.";
    }
  }
  return { count, firstFailure };
}

export async function applicationScope(url: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(url),
  );
  return (
    "application:v1:" +
    Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("")
  );
}
