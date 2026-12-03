import type { Field, Proposal } from "./core";

type Scan = { scanId: string; url: string; fields: Field[] };
export type PageScan = Scan & {
  tabId: number;
  documentId: string;
  scope: string;
};
type Result = { ok: boolean; reason: string };
type FieldTarget = { documentId: string; scanId: string; fieldId: string };
const frameTargets = new WeakMap<PageScan, Map<string, FieldTarget>>();

export type PageBridge = {
  scan(): Scan;
  isDirty(expectedScanId: string): boolean;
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
}

function useFrame(
  topUrl: string,
  action:
    | { kind: "probe" }
    | { kind: "scan" }
    | { kind: "dirty"; scanId: string }
    | { kind: "fill"; scanId: string; fieldId: string; value: string },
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
    if (action.kind === "dirty")
      return globalThis.applicationAgentStarter?.isDirty(action.scanId);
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

async function scanChildren(page: PageScan) {
  let eligible: chrome.scripting.InjectionResult<ReturnType<typeof useFrame>>[];
  try {
    eligible = await chrome.scripting.executeScript({
      target: { tabId: page.tabId, allFrames: true },
      func: useFrame,
      args: [page.url, { kind: "probe" }],
    });
  } catch {
    // Chrome can reject all-frame injections if a frame is inaccessible.
    return;
  }
  const targets = new Map<string, FieldTarget>();
  for (const frame of eligible) {
    if (frame.result !== true || !frame.documentId || frame.frameId === 0)
      continue;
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
      for (const field of child.fields) {
        const id = "frame-" + frame.frameId + "-" + field.id;
        targets.set(id, {
          documentId: frame.documentId,
          scanId: child.scanId,
          fieldId: field.id,
        });
        page.fields.push({ ...field, id });
      }
    } catch {
      // Frames can navigate while a scan is running. Keep the available fields.
    }
  }
  frameTargets.set(page, targets);
}

export async function scanPage(): Promise<PageScan> {
  const tab = await activeTab();
  const target = { tabId: tab.id };
  await chrome.scripting.executeScript({ target, files: ["page.js"] });
  const [result] = await chrome.scripting.executeScript({
    target,
    func: () => globalThis.applicationAgentStarter?.scan(),
  });
  if (!result?.result || !result.documentId)
    throw Error("Could not scan this application.");
  const scope = await applicationScope(result.result.url);
  const page = {
    ...result.result,
    tabId: tab.id,
    documentId: result.documentId,
    scope,
  };
  await scanChildren(page);
  await assertCurrentPage(page);
  return page;
}

export async function scanHasChanges(page: PageScan) {
  const targets = new Map([[page.documentId, page.scanId]]);
  for (const target of frameTargets.get(page)?.values() ?? []) {
    targets.set(target.documentId, target.scanId);
  }
  try {
    await assertCurrentPage(page);
    for (const [documentId, scanId] of targets) {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: page.tabId, documentIds: [documentId] },
        func: useFrame,
        args: [page.url, { kind: "dirty", scanId }],
      });
      if (frame?.result !== false) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export async function fillApproved(
  page: PageScan,
  proposals: Proposal[],
  memoryIsCurrent: () => Promise<boolean>,
) {
  let count = 0;
  let firstFailure: string | undefined;
  for (const proposal of proposals) {
    if (proposal.status !== "verified" && proposal.status !== "draft") {
      firstFailure ??= "Only reviewed, verified answers can be filled.";
      continue;
    }
    try {
      if (!(await memoryIsCurrent())) {
        firstFailure ??= "Applicant memory changed. Review the answers again.";
        break;
      }
      const tab = await activeTab();
      if (tab.id !== page.tabId || tab.url !== page.url) {
        firstFailure ??= "Return to the original application and rescan.";
        break;
      }

      const frame = frameTargets.get(page)?.get(proposal.id);
      const [injection] = await chrome.scripting.executeScript({
        target: {
          tabId: page.tabId,
          documentIds: [frame?.documentId ?? page.documentId],
        },
        func: useFrame,
        args: [
          page.url,
          {
            kind: "fill",
            scanId: frame?.scanId ?? page.scanId,
            fieldId: frame?.fieldId ?? proposal.id,
            value: proposal.value,
          },
        ],
      });
      const result = injection?.result;
      if (result && typeof result === "object" && "ok" in result) {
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
