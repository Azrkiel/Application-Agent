import { defineBackground } from "wxt/utils/define-background";
import { ATS_PLATFORMS, atsPlatforms, detectApplication } from "../src/ats";

const badgeKey = "applicationDetectionBadgeTabs";

export default defineBackground(() => {
  // Native action-to-panel toggling can bypass the activeTab grant. Reset
  // the saved behavior from older builds and open from the action gesture.
  const resetPanelBehavior = () => {
    void chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: false })
      .catch(console.error);
  };
  resetPanelBehavior();
  chrome.runtime.onInstalled.addListener(resetPanelBehavior);
  chrome.runtime.onStartup.addListener(resetPanelBehavior);
  chrome.action.onClicked.addListener(({ windowId }) => {
    void chrome.sidePanel.open({ windowId }).catch(console.error);
  });

  let origins: string[] = [];
  let queue = Promise.resolve();

  function schedule(action: () => Promise<void>) {
    queue = queue.then(action).catch(() => {
      // Tabs may close while Chrome processes a permission or navigation event.
      // No browser URL, tab metadata, or page content is logged.
    });
  }

  async function badgeTabs(): Promise<number[]> {
    const data = await chrome.storage.session.get(badgeKey);
    return (data[badgeKey] as number[] | undefined) ?? [];
  }

  async function clearBadge(tabId: number) {
    const tabs = await badgeTabs();
    if (!tabs.includes(tabId)) return;
    await chrome.action
      .setBadgeText({ tabId, text: "" })
      .catch(() => undefined);
    await chrome.storage.session.set({
      [badgeKey]: tabs.filter((id) => id !== tabId),
    });
  }

  function permittedJobOrigin(url: string | undefined) {
    if (!url || !origins.length) return;
    const platform = detectApplication(url);
    if (!platform) return;
    const origin = new URL(url).origin + "/*";
    if (
      origins.includes(origin) ||
      (platform === "workday" &&
        origins.includes(ATS_PLATFORMS.workday.origins[0]))
    ) {
      return origin;
    }
  }

  async function setBadge(tab: chrome.tabs.Tab) {
    if (tab.id === undefined) return;
    const origin = permittedJobOrigin(tab.url);
    if (
      !origin ||
      !(await chrome.permissions.contains({ origins: [origin] }))
    ) {
      await clearBadge(tab.id);
      return;
    }
    const tabs = await badgeTabs();
    if (!tabs.includes(tab.id)) {
      await chrome.storage.session.set({ [badgeKey]: [...tabs, tab.id] });
    }
    await chrome.action.setBadgeText({ tabId: tab.id, text: "JOB" });
  }

  const updated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (
    tabId,
    change,
    observed,
  ) => {
    if (
      (change.url !== undefined || change.status === "complete") &&
      permittedJobOrigin(observed.url)
    ) {
      schedule(async () => {
        const tab = await chrome.tabs.get(tabId).catch(() => undefined);
        if (tab) await setBadge(tab);
        else await clearBadge(tabId);
      });
    } else if (change.url !== undefined || change.status) {
      schedule(() => clearBadge(tabId));
    }
  };

  const removed = (tabId: number) => schedule(() => clearBadge(tabId));

  async function refresh() {
    const grants = (await chrome.permissions.getAll()).origins ?? [];
    origins = atsPlatforms.flatMap((platform) =>
      ATS_PLATFORMS[platform].origins.filter((origin) =>
        grants.includes(origin),
      ),
    );
    await Promise.all(
      (await badgeTabs()).map((tabId) =>
        chrome.action.setBadgeText({ tabId, text: "" }).catch(() => undefined),
      ),
    );
    await chrome.storage.session.remove(badgeKey);
    if (!origins.length) {
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
      return;
    }
    if (!chrome.tabs.onUpdated.hasListener(updated))
      chrome.tabs.onUpdated.addListener(updated);
    if (!chrome.tabs.onRemoved.hasListener(removed))
      chrome.tabs.onRemoved.addListener(removed);
    for (const tab of await chrome.tabs.query({ url: origins }))
      await setBadge(tab);
  }

  // Synchronous registration lets Chrome wake a suspended MV3 worker for
  // navigations. refresh() removes these immediately if nothing is granted.
  chrome.tabs.onUpdated.addListener(updated);
  chrome.tabs.onRemoved.addListener(removed);
  chrome.permissions.onAdded.addListener(() => schedule(refresh));
  chrome.permissions.onRemoved.addListener(() => schedule(refresh));
  schedule(refresh);
});
