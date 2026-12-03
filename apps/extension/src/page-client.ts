import type { Field, Proposal } from "./core";

type Scan = { scanId: string; url: string; fields: Field[] };
export type PageScan = Scan & {
  tabId: number;
  documentId: string;
  scope: string;
};
type Result = { ok: boolean; reason: string };

export type PageBridge = {
  scan(): Scan;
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
  return {
    ...result.result,
    tabId: tab.id,
    documentId: result.documentId,
    scope,
  };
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

      const [result] = await chrome.scripting.executeScript({
        target: { tabId: page.tabId, documentIds: [page.documentId] },
        func: (scanId, fieldId, value) =>
          globalThis.applicationAgentStarter?.fill(scanId, fieldId, value),
        args: [page.scanId, proposal.id, proposal.value],
      });
      if (result?.result?.ok) count++;
      else firstFailure ??= result?.result?.reason ?? "Rescan the page.";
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
