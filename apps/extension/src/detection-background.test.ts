import { afterEach, describe, expect, it, vi } from "vitest";
import background from "../entrypoints/background";
import { ATS_PLATFORMS } from "./ats";

const [greenhouse, alternateGreenhouse] = ATS_PLATFORMS.greenhouse.origins;
const [workday] = ATS_PLATFORMS.workday.origins;
const [lever] = ATS_PLATFORMS.lever.origins;
const trackedTabs = "applicationDetectionBadgeTabs";

function event<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener(listener: (...args: Args) => void) {
      listeners.add(listener);
    },
    removeListener(listener: (...args: Args) => void) {
      listeners.delete(listener);
    },
    hasListener(listener: (...args: Args) => void) {
      return listeners.has(listener);
    },
    emit(...args: Args) {
      for (const listener of listeners) listener(...args);
    },
    listeners,
  };
}

function allows(grant: string, url: string) {
  const origin = new URL(url).origin + "/*";
  return (
    grant === origin ||
    (grant === workday && origin.endsWith(".myworkdayjobs.com/*"))
  );
}

function chromeFixture(
  initialGrants: string[] = [],
  savedBadges: number[] = [],
) {
  const grants = new Set(initialGrants);
  const storage = new Map<string, number[]>([[trackedTabs, savedBadges]]);
  const badges = new Map(savedBadges.map((tabId) => [tabId, "JOB"]));
  const tabs = new Map([
    [1, "https://boards.greenhouse.io/fixture/jobs/123?token=fixture-secret"],
    [2, "https://job-boards.greenhouse.io/fixture/jobs/123"],
    [3, "https://unrelated.example.test/fixture/jobs/123"],
    [4, "https://boards.greenhouse.io/fixture"],
    [5, "https://fixture.wd5.myworkdayjobs.com/en-US/site/job/City/Role_R12"],
    [6, "https://jobs.lever.co/fixture/02c426bd-1e36-43d8-9a42-ae4a94ce75eb"],
  ]);
  const added = event<[chrome.permissions.Permissions]>();
  const revoked = event<[chrome.permissions.Permissions]>();
  const updated =
    event<
      [number, { url?: string; status?: string }, { id: number; url?: string }]
    >();
  const removed = event<[number]>();
  const api = {
    sidePanel: {
      setPanelBehavior: vi.fn(async () => {}),
      open: vi.fn(async () => {}),
    },
    runtime: {
      onInstalled: event<[]>(),
      onStartup: event<[]>(),
    },
    action: {
      onClicked: event<[Pick<chrome.tabs.Tab, "windowId">]>(),
      setBadgeText: vi.fn(
        async ({ tabId, text }: { tabId: number; text: string }) => {
          if (text) badges.set(tabId, text);
          else badges.delete(tabId);
        },
      ),
    },
    storage: {
      session: {
        get: vi.fn(async (key: string) => ({ [key]: storage.get(key) })),
        set: vi.fn(async (values: Record<string, number[]>) => {
          for (const [key, value] of Object.entries(values))
            storage.set(key, value);
        }),
        remove: vi.fn(async (key: string) => {
          storage.delete(key);
        }),
      },
    },
    permissions: {
      getAll: vi.fn(async () => ({ origins: [...grants] })),
      contains: vi.fn(async ({ origins }: { origins: string[] }) =>
        origins.every((origin) =>
          [...grants].some((grant) => allows(grant, origin)),
        ),
      ),
      request: vi.fn(async ({ origins }: { origins: string[] }) => {
        for (const origin of origins) grants.add(origin);
        added.emit({ origins });
        return true;
      }),
      remove: vi.fn(async ({ origins }: { origins: string[] }) => {
        for (const origin of origins) grants.delete(origin);
        revoked.emit({ origins });
        return true;
      }),
      onAdded: added,
      onRemoved: revoked,
    },
    tabs: {
      get: vi.fn(async (tabId: number) => {
        const url = tabs.get(tabId);
        if (!url) throw new Error("Tab closed.");
        return { id: tabId, url };
      }),
      query: vi.fn(async ({ url }: { url: string[] }) =>
        [...tabs]
          .filter(([, address]) => url.some((grant) => allows(grant, address)))
          .map(([id, address]) => ({ id, url: address })),
      ),
      onUpdated: updated,
      onRemoved: removed,
    },
  };
  vi.stubGlobal("chrome", api);
  background.main();
  return {
    api,
    badges,
    storage,
    tabs,
    navigate(tabId: number, url: string) {
      tabs.set(tabId, url);
      updated.emit(tabId, { url }, { id: tabId, url });
    },
    close(tabId: number) {
      tabs.delete(tabId);
      removed.emit(tabId);
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

it("AA-040 opens the side panel from the toolbar gesture in the clicked window", () => {
  const { api } = chromeFixture();
  api.runtime.onInstalled.emit();
  api.runtime.onStartup.emit();
  expect(api.sidePanel.setPanelBehavior.mock.calls).toEqual([
    [{ openPanelOnActionClick: false }],
    [{ openPanelOnActionClick: false }],
    [{ openPanelOnActionClick: false }],
  ]);
  expect(api.sidePanel.open).not.toHaveBeenCalled();

  api.action.onClicked.emit({ windowId: 42 });
  expect(api.sidePanel.open).toHaveBeenCalledExactlyOnceWith({ windowId: 42 });
});

describe("AA-046 optional background application detection", () => {
  it("clears remembered badge IDs and detaches tab listeners at startup without grants", async () => {
    const { api, badges, storage } = chromeFixture([], [7]);
    await vi.waitFor(() => expect(api.tabs.onUpdated.listeners.size).toBe(0));
    expect(api.tabs.onRemoved.listeners.size).toBe(0);
    expect(api.tabs.query).not.toHaveBeenCalled();
    expect(api.tabs.get).not.toHaveBeenCalled();
    expect(badges.size).toBe(0);
    expect(storage.has(trackedTabs)).toBe(false);
  });

  it("handles permission events, queries only granted origins, and never re-reads ungranted tabs", async () => {
    const { api, badges, storage, navigate, close } = chromeFixture();
    await vi.waitFor(() => expect(api.tabs.onUpdated.listeners.size).toBe(0));
    await api.permissions.request({ origins: [greenhouse, workday] });
    await vi.waitFor(() => expect([...badges.keys()]).toEqual([1, 5]));
    expect(api.tabs.query).toHaveBeenCalledExactlyOnceWith({
      url: [greenhouse, workday],
    });
    expect(api.tabs.onUpdated.listeners.size).toBe(1);
    expect(api.tabs.onRemoved.listeners.size).toBe(1);
    expect(storage.get(trackedTabs)).toEqual([1, 5]);

    navigate(2, "https://job-boards.greenhouse.io/fixture/jobs/456");
    navigate(3, "https://unrelated.example.test/fixture/jobs/999");
    navigate(4, "https://boards.greenhouse.io/fixture/jobs/456");
    await vi.waitFor(() => expect(badges.get(4)).toBe("JOB"));
    expect(api.tabs.get.mock.calls).toEqual([[4]]);
    expect(
      api.permissions.contains.mock.calls.flatMap(([item]) => item.origins),
    ).not.toContain("https://job-boards.greenhouse.io/*");

    navigate(1, "https://boards.greenhouse.io/fixture");
    close(4);
    await vi.waitFor(() => expect([...badges.keys()]).toEqual([5]));

    await api.permissions.remove({
      origins: [greenhouse, alternateGreenhouse],
    });
    await vi.waitFor(() =>
      expect(api.tabs.query).toHaveBeenLastCalledWith({ url: [workday] }),
    );
    await vi.waitFor(() => expect(badges.get(5)).toBe("JOB"));
    expect(api.tabs.onUpdated.listeners.size).toBe(1);
    await api.permissions.remove({ origins: [workday] });
    await vi.waitFor(() => expect(api.tabs.onUpdated.listeners.size).toBe(0));
    expect(api.tabs.onRemoved.listeners.size).toBe(0);
    expect(badges.size).toBe(0);
    expect(storage.has(trackedTabs)).toBe(false);
    expect(await api.permissions.getAll()).toEqual({ origins: [] });

    navigate(4, "https://boards.greenhouse.io/fixture/jobs/789");
    expect(api.tabs.get.mock.calls).toEqual([[4]]);
    expect(api.tabs.query).toHaveBeenCalledTimes(2);
  });

  it("refreshes a suspended worker from current grants and rechecks cached events before badging", async () => {
    const { api, badges, tabs, navigate } = chromeFixture([lever], [1]);
    await vi.waitFor(() => expect([...badges.keys()]).toEqual([6]));
    expect(api.action.setBadgeText).toHaveBeenCalledWith({
      tabId: 1,
      text: "",
    });
    expect(api.tabs.query).toHaveBeenCalledExactlyOnceWith({ url: [lever] });

    navigate(
      6,
      "https://jobs.lever.co/fixture/02c426bd-1e36-43d8-9a42-ae4a94ce75eb/apply",
    );
    tabs.set(6, "https://unrelated.example.test/another");
    await vi.waitFor(() => expect(badges.size).toBe(0));
    expect(api.tabs.get).toHaveBeenCalledExactlyOnceWith(6);
  });
});
