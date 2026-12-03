import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("migrates confirmed legacy facts to encrypted memory only after consent", async () => {
  test.skip(
    process.env.AA_TEST_PROTOTYPE === "1",
    "Requires the encrypted vault.",
  );
  const profile = await mkdtemp(join(tmpdir(), "application-agent-migration-"));
  const extension = resolve("apps/extension/.output/chrome-mv3");
  const passphrase = "synthetic migration passphrase";
  const answer = "The old application had a workshop.";
  const legacy = {
    version: 1,
    facts: [
      {
        id: "old-name",
        question: "First name",
        answer: "Fictional",
        scope: "global",
        confirmed: true,
      },
      {
        id: "old-motivation",
        question: "Why are you interested in this employer?",
        answer,
        scope: "global",
        confirmed: true,
      },
    ],
    documents: [],
  };
  let browser: BrowserContext | undefined;

  async function openPanel() {
    browser = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      executablePath: process.env.AA_CHROMIUM_PATH || undefined,
      args: [
        "--disable-extensions-except=" + extension,
        "--load-extension=" + extension,
      ],
    });
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    const panel = await browser.newPage();
    await panel.goto(
      `chrome-extension://${new URL(worker.url()).hostname}/sidepanel.html`,
    );
    return panel;
  }

  try {
    const seed = await openPanel();
    await seed.evaluate(
      (profile) => chrome.storage.local.set({ profile }),
      legacy,
    );
    await seed.reload();
    await seed.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await seed
      .getByLabel("Confirm passphrase", { exact: true })
      .fill(passphrase);
    await seed.getByRole("button", { name: "Create encrypted memory" }).click();
    await seed.getByText("Applicant memory", { exact: true }).click();

    const migrate = seed.getByRole("button", {
      name: "Migrate legacy local memory",
    });
    seed.once("dialog", (dialog) => void dialog.dismiss());
    await migrate.click();
    await expect(seed.locator("#facts article")).toHaveCount(0);
    expect(
      await seed.evaluate(
        async () => (await chrome.storage.local.get("profile")).profile,
      ),
    ).toEqual(legacy);

    seed.once("dialog", (dialog) => void dialog.accept());
    await migrate.click();
    await expect(seed.getByRole("status")).toContainText(
      "Legacy profile migrated.",
    );
    await expect(migrate).toHaveCount(0);
    expect(
      await seed.evaluate(
        async () => (await chrome.storage.local.get("profile")).profile,
      ),
    ).toBeUndefined();
    const download = seed.waitForEvent("download");
    await seed.getByRole("button", { name: "Export encrypted backup" }).click();
    const backup = await (await download).path();
    const encrypted = await readFile(backup, "utf8");
    expect(encrypted).not.toContain(answer);
    expect(encrypted).not.toContain("Fictional");

    await browser?.close();
    const restarted = await openPanel();
    await restarted.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await restarted.getByRole("button", { name: "Unlock memory" }).click();
    await restarted.getByText("Applicant memory", { exact: true }).click();
    const stored = restarted.locator("#facts article");
    await expect(stored).toHaveCount(2);
    await expect(stored.filter({ hasText: "Fictional" })).toContainText(
      "All applications",
    );
    await expect(stored.filter({ hasText: answer })).toContainText(
      "Never reuse",
    );

    restarted.once("dialog", (dialog) => void dialog.accept());
    await restarted.getByLabel("Migrate legacy profile JSON").setInputFiles({
      name: "synthetic-legacy.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(legacy)),
    });
    await expect(restarted.getByRole("status")).toContainText(
      "Legacy profile migrated.",
    );
    await expect(stored).toHaveCount(2);
  } finally {
    await browser?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
