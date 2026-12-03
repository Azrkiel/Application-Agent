import { expect, test, chromium } from "@playwright/test";
import { join, resolve } from "node:path";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";

const prototype = process.env.AA_TEST_PROTOTYPE === "1";
const extension = resolve(
  prototype ? "prototype" : "apps/extension/.output/chrome-mv3",
);

test("loads the unpacked extension and scans the synthetic application", async () => {
  const copy = await mkdtemp(join(tmpdir(), "application-agent-"));
  await cp(extension, copy, { recursive: true });
  const manifestPath = join(copy, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = [
    ...(manifest.host_permissions ?? []),
    "http://127.0.0.1/*",
  ];
  await writeFile(manifestPath, JSON.stringify(manifest));
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.AA_CHROMIUM_PATH || undefined,
    args: ["--disable-extensions-except=" + copy, "--load-extension=" + copy],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const page = await context.newPage();
    await page.goto("http://127.0.0.1:8765/demo-application.html");
    const panel = await context.newPage();
    const origin = "chrome-extension://" + new URL(worker.url()).hostname;
    await panel.goto(origin + (prototype ? "/panel.html" : "/sidepanel.html"));

    // The harness opens the panel as a tab. Select the fixture as the active
    // application through a test-only query override in the panel context.
    await panel.evaluate(() => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (async () =>
        await query({ url: "http://127.0.0.1:8765/*" })) as typeof query;
    });
    if (!prototype) {
      await panel
        .getByLabel("Passphrase", { exact: true })
        .fill("synthetic browser passphrase");
      await panel
        .getByLabel("Confirm passphrase", { exact: true })
        .fill("synthetic browser passphrase");
      await panel
        .getByRole("button", { name: "Create encrypted memory" })
        .click();
    }
    await panel.locator("#scan").click();
    await expect(panel.locator("#fields")).toContainText("Email address");
    const email = page.getByLabel("Email address");
    await expect(email).toBeEmpty();
    await panel.getByText("Applicant memory", { exact: true }).click();
    await panel.locator("#question").fill("Email");
    await panel.locator("#answer").fill("synthetic@example.test");
    await panel.locator("#remember").click();
    await expect(panel.locator("#fields")).toContainText(
      "synthetic@example.test",
    );
    await expect(email).toBeEmpty();
    await panel
      .getByRole("checkbox", { name: /Approve this exact answer/ })
      .check();
    if (!prototype) {
      const fields = panel.locator("#fields");
      const approval = panel.getByRole("checkbox", {
        name: /Approve this exact answer/,
      });
      const pendingPageAnswer = page.getByLabel("Phone number");
      await pendingPageAnswer.fill("Typed by applicant");
      const pendingClarification = panel.getByLabel("Confirmed answer", {
        exact: true,
      });
      await pendingClarification.fill("Pending clarification");
      await page.evaluate(() => {
        const form = document.querySelector("form");
        if (!form) throw Error("Missing fixture form.");
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          form.dataset.submitted = "true";
        });
        const label = document.createElement("label");
        label.textContent = "New application question";
        label.append(document.createElement("input"));
        form.prepend(label);
        form.querySelector("input[type=url]")?.closest("label")?.remove();
      });
      await expect(fields).toContainText("New application question");
      await expect(fields).not.toContainText("GitHub URL");
      await expect(approval).toBeChecked();
      await expect(pendingClarification).toHaveValue("Pending clarification");
      await expect(pendingPageAnswer).toHaveValue("Typed by applicant");
      await expect(page.getByLabel("New application question")).toBeEmpty();
      await expect(email).toBeEmpty();

      await page.evaluate(() => {
        const input = document.querySelector("input[type=email]");
        input?.replaceWith(input.cloneNode());
      });
      await expect(approval).not.toBeChecked();
      await expect(panel.locator("#fill")).toBeDisabled();
      await approval.check();

      await page.evaluate(() => {
        history.pushState({}, "", "?step=2");
        document
          .querySelector("form")
          ?.insertAdjacentHTML(
            "beforeend",
            "<label>Next step question <input></label>",
          );
      });
      await expect(fields).toContainText("Next step question");
      await expect(approval).not.toBeChecked();
      await expect(panel.locator("#fill")).toBeDisabled();
      await expect(email).toBeEmpty();
      await expect(pendingPageAnswer).toHaveValue("Typed by applicant");
      await expect(page.locator("form")).not.toHaveAttribute(
        "data-submitted",
        "true",
      );
      await approval.check();

      // Even a route round trip completed before the next poll invalidates review.
      await page.evaluate(() => {
        history.pushState({}, "", "?step=3");
        history.replaceState({}, "", "?step=2");
        document
          .querySelector("form")
          ?.insertAdjacentHTML(
            "beforeend",
            "<label>Route round trip question <input></label>",
          );
      });
      await expect(fields).toContainText("Route round trip question");
      await expect(approval).not.toBeChecked();
      await expect(email).toBeEmpty();
      await approval.check();
    }
    await panel.locator("#fill").click();
    await expect(email).toHaveValue("synthetic@example.test");
    await expect(page.getByLabel("Full name")).toBeEmpty();
    await expect(page.getByLabel("Work authorization")).toHaveValue("");
  } finally {
    await context.close();
    await rm(copy, { recursive: true, force: true });
  }
});
