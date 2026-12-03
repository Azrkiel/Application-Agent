import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("reviews a backup, cancels safely, and persists only the selected vault record", async () => {
  test.skip(
    process.env.AA_TEST_PROTOTYPE === "1",
    "Requires an encrypted vault.",
  );
  const profile = await mkdtemp(join(tmpdir(), "application-agent-reconcile-"));
  const extension = resolve("apps/extension/.output/chrome-mv3");
  const passphrase = "synthetic reconciliation passphrase";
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
      "chrome-extension://" +
        new URL(worker.url()).hostname +
        "/sidepanel.html",
    );
    return panel;
  }

  try {
    const panel = await openPanel();
    const openMemory = () =>
      panel.getByText("Applicant memory", { exact: true }).click();
    const saveFact = async (question: string, answer: string) => {
      await panel.locator("#question").fill(question);
      await panel.locator("#answer").fill(answer);
      await panel.locator("#remember").click();
      await expect(panel.locator("#facts")).toContainText(answer);
    };
    const deleteFact = async (answer: string) => {
      panel.once("dialog", (dialog) => void dialog.accept());
      await panel
        .locator("#facts article")
        .filter({ hasText: answer })
        .getByRole("button", { name: "Delete fact" })
        .click();
      await expect(panel.locator("#facts")).not.toContainText(answer);
    };

    await panel.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await panel
      .getByLabel("Confirm passphrase", { exact: true })
      .fill(passphrase);
    await panel
      .getByRole("button", { name: "Create encrypted memory" })
      .click();
    await openMemory();
    await saveFact("Synthetic email", "restore@example.test");
    await saveFact("Other synthetic email", "deleted@example.test");
    const download = panel.waitForEvent("download");
    await panel
      .getByRole("button", { name: "Export encrypted backup" })
      .click();
    const backup = await (await download).path();

    await deleteFact("restore@example.test");
    await deleteFact("deleted@example.test");
    await saveFact("Current synthetic email", "current@example.test");
    await panel.getByRole("button", { name: "Lock memory" }).click();
    await panel.getByText("Restore encrypted backup", { exact: true }).click();
    const inspectBackup = async (secret: string) => {
      await panel
        .getByLabel("Encrypted backup", { exact: true })
        .setInputFiles(backup);
      await panel.getByLabel("Backup passphrase").fill(secret);
      await panel.getByRole("button", { name: "Preview backup" }).click();
    };
    const review = async () => {
      await panel.getByLabel("Current vault passphrase").fill(passphrase);
      await panel
        .getByRole("button", { name: "Review reconciliation" })
        .click();
      await expect(
        panel.getByRole("heading", { name: "Reconcile vault records" }),
      ).toBeVisible();
    };

    await inspectBackup("synthetic wrong passphrase");
    await expect(panel.getByRole("status")).toContainText(
      "Incorrect passphrase",
    );
    await inspectBackup(passphrase);
    await expect(
      panel.getByRole("button", { name: "Restore as separate copy" }),
    ).toBeVisible();
    await review();
    await expect(panel.getByText("Current version is absent.")).toHaveCount(2);
    const choice = panel.getByRole("group", {
      name: "synthetic email",
      exact: true,
    });
    await expect(choice).toContainText("restore@example.test");
    await expect(choice).toContainText("scope global");
    await expect(
      panel.getByText("Missing from backup. Keep the current record."),
    ).toBeVisible();
    const confirm = panel.getByRole("button", {
      name: "Confirm reconciliation",
    });
    await expect(confirm).toBeDisabled();
    await choice.getByRole("checkbox", { name: "Use backup version" }).check();
    await panel.getByRole("button", { name: "Cancel reconciliation" }).click();
    await panel.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await panel.getByRole("button", { name: "Unlock memory" }).click();
    await openMemory();
    await expect(panel.locator("#facts")).toContainText("current@example.test");
    await expect(panel.locator("#facts")).not.toContainText(
      "restore@example.test",
    );

    await panel.getByRole("button", { name: "Lock memory" }).click();
    await panel.getByText("Restore encrypted backup", { exact: true }).click();
    await inspectBackup(passphrase);
    await review();
    await choice.getByRole("checkbox", { name: "Use backup version" }).check();
    await confirm.click();
    await openMemory();
    await expect(panel.locator("#facts")).toContainText("restore@example.test");
    await expect(panel.locator("#facts")).not.toContainText(
      "deleted@example.test",
    );
    await saveFact("After reconciliation", "usable@example.test");
    await browser?.close();

    const restarted = await openPanel();
    await expect(restarted.locator("select[name=owner] option")).toHaveCount(1);
    await restarted.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await restarted.getByRole("button", { name: "Unlock memory" }).click();
    await restarted.getByText("Applicant memory", { exact: true }).click();
    const facts = restarted.locator("#facts");
    await expect(facts).toContainText("restore@example.test");
    await expect(facts).toContainText("current@example.test");
    await expect(facts).toContainText("usable@example.test");
    await expect(facts).not.toContainText("deleted@example.test");
  } finally {
    await browser?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
