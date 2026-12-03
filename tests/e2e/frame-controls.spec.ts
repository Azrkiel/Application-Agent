import { expect, test, chromium } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test.skip(
  process.env.AA_TEST_PROTOTYPE === "1",
  "Frames belong to the new extension.",
);

test("fills the exact same-origin frame and leaves foreign and stale frames untouched", async () => {
  const copy = await mkdtemp(join(tmpdir(), "application-agent-frames-"));
  await cp(resolve("apps/extension/.output/chrome-mv3"), copy, {
    recursive: true,
  });
  const manifestPath = join(copy, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  // Grant both test origins so skipping the foreign frame exercises the
  // extension's same-origin check rather than Chrome's permission check.
  manifest.host_permissions = ["http://127.0.0.1/*", "http://localhost/*"];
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
    const fixtureURL = "http://127.0.0.1:8765/demo-application.html";
    const fixture = await context.newPage();
    await fixture.goto(fixtureURL);
    await fixture.setContent(`
      <label>Top email<input type="email"></label>
      <iframe id="same" src="${fixtureURL}?frame=same"></iframe>
      <iframe id="foreign" src="http://localhost:8765/demo-application.html?frame=foreign"></iframe>
      <iframe id="empty" src="${fixtureURL}?frame=empty"></iframe>
    `);
    const sameEmail = fixture.frameLocator("#same").getByLabel("Email address");
    const foreignEmail = fixture
      .frameLocator("#foreign")
      .getByLabel("Email address");
    await expect(sameEmail).toBeEmpty();
    await expect(foreignEmail).toBeEmpty();
    const emptyFrame = fixture.frameLocator("#empty").locator("body");
    await expect(emptyFrame).toContainText("Practice application");
    await emptyFrame.evaluate((body) => body.replaceChildren());

    const panel = await context.newPage();
    const origin = "chrome-extension://" + new URL(worker.url()).hostname;
    await panel.goto(origin + "/sidepanel.html");
    await panel.evaluate(() => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (() =>
        query({ url: "http://127.0.0.1:8765/*" })) as typeof query;
    });
    await panel
      .getByLabel("Passphrase", { exact: true })
      .fill("synthetic frame passphrase");
    await panel
      .getByLabel("Confirm passphrase", { exact: true })
      .fill("synthetic frame passphrase");
    await panel
      .getByRole("button", { name: "Create encrypted memory" })
      .click();
    await panel.locator("#scan").click();

    const fields = panel.locator("#fields");
    const childEmail = fields
      .locator("article")
      .filter({ hasText: "Email address" });
    await expect(fields).toContainText("Top email");
    await expect(childEmail).toHaveCount(1);
    await panel.getByText("Applicant memory", { exact: true }).click();
    await panel.locator("#question").fill("Email");
    await panel.locator("#answer").fill("frame@example.test");
    await panel.locator("#remember").click();
    const approval = childEmail.getByRole("checkbox", {
      name: /Approve this exact answer/,
    });
    await approval.check();
    await panel.evaluate(() => {
      const execute = chrome.scripting.executeScript.bind(chrome.scripting);
      chrome.scripting.executeScript = ((
        injection: Parameters<typeof execute>[0],
      ) => {
        const action = injection.args?.[1] as { kind?: string } | undefined;
        if (action?.kind !== "fill") return execute(injection);
        return new Promise((resolve, reject) => {
          window.addEventListener(
            "release-test-fill",
            () => {
              execute(injection).then(resolve, reject);
            },
            { once: true },
          );
          document.body.dataset.fillPending = "true";
          chrome.scripting.executeScript = execute;
        });
      }) as typeof execute;
    });
    await panel.locator("#fill").click();
    await expect(panel.locator("body")).toHaveAttribute(
      "data-fill-pending",
      "true",
    );

    await fixture.locator("#same").evaluate((iframe) => {
      (iframe as HTMLIFrameElement).src += "&reload=1";
    });
    await expect
      .poll(() =>
        fixture.frames().some((frame) => frame.url().includes("reload=1")),
      )
      .toBe(true);
    await panel.evaluate(() =>
      window.dispatchEvent(new Event("release-test-fill")),
    );
    await expect(panel.locator("#status")).toContainText(
      "Filled 0 approved fields.",
    );
    await expect(approval).not.toBeChecked();
    await expect(panel.locator("#fill")).toBeDisabled();
    await expect(sameEmail).toBeEmpty();

    await emptyFrame.evaluate((body) => {
      body.innerHTML = "<label>Late frame question <input></label>";
    });
    await expect(fields).toContainText("Late frame question");

    await approval.check();
    await panel.locator("#fill").click();
    await expect(sameEmail).toHaveValue("frame@example.test");
    await expect(foreignEmail).toBeEmpty();
    await expect(fixture.getByLabel("Top email")).toBeEmpty();

    await panel.evaluate(() => {
      const execute = chrome.scripting.executeScript.bind(chrome.scripting);
      chrome.scripting.executeScript = ((
        injection: Parameters<typeof execute>[0],
      ) => {
        if (injection.target.allFrames)
          return Promise.reject(new Error("Frame permission denied"));
        return execute(injection);
      }) as typeof execute;
    });
    await panel.locator("#scan").click();
    await expect(fields).toContainText("Top email");
    await expect(childEmail).toHaveCount(0);
  } finally {
    await context.close();
    await rm(copy, { recursive: true, force: true });
  }
});
