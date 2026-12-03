import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cases = [
  {
    platform: "greenhouse",
    approved: ["First name", "Jordan", "Jordan"],
    unapproved: ["Last name", "Example"],
    existing: ["Email address", "prefilled@example.test"],
    protected: "Work authorization",
    custom: "Location search",
    unknown: "Résumé text",
  },
  {
    platform: "lever",
    approved: ["Full name", "Jordan Example", "Jordan Example"],
    unapproved: ["Email address", "candidate@example.test"],
    existing: ["Current company", "Applicant-entered company"],
    protected: "Privacy policy consent",
    custom: "Additional links",
    unknown: "Additional information",
  },
  {
    platform: "ashby",
    approved: ["Office preference", "South office", "south"],
    unapproved: ["Full name", "Jordan Example"],
    existing: ["Email address", "prefilled@example.test"],
    protected: "Demographic questionnaire",
    custom: "Areas of interest",
    unknown: "Describe a relevant project",
  },
  {
    platform: "workday",
    approved: ["Phone number", "202-555-0104", "202-555-0104"],
    unapproved: ["First name", "Jordan"],
    existing: ["Email address", "prefilled@example.test"],
    protected: "Certify application accuracy",
    custom: "Skills search",
    unknown: "Previous job title",
  },
] as const;

test.skip(process.env.AA_TEST_PROTOTYPE === "1", "Requires encrypted memory.");

for (const fixture of cases) {
  test(`${fixture.platform} synthetic controls fill only the exact approved native answer`, async () => {
    const copy = await mkdtemp(join(tmpdir(), "application-agent-ats-"));
    let context: BrowserContext | undefined;
    try {
      await cp(resolve("apps/extension/.output/chrome-mv3"), copy, {
        recursive: true,
      });
      const manifestPath = join(copy, "manifest.json");
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      // These fixtures exercise the generic scanner and exact approval flow.
      // The manifest override grants only the local origin for this harness.
      manifest.host_permissions = ["http://127.0.0.1/*"];
      await writeFile(manifestPath, JSON.stringify(manifest));
      context = await chromium.launchPersistentContext("", {
        channel: "chromium",
        executablePath: process.env.AA_CHROMIUM_PATH || undefined,
        args: [
          "--disable-extensions-except=" + copy,
          "--load-extension=" + copy,
        ],
      });
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker"));
      const page = await context.newPage();
      let filePickers = 0;
      page.on("filechooser", () => filePickers++);
      const origin = "http://127.0.0.1:8765";
      const url = `${origin}/fixtures/ats/${fixture.platform}.html`;
      const response = await page.goto(url);
      expect(response?.status()).toBe(200);
      await page.evaluate(() => {
        const form = document.querySelector("form");
        if (!form) throw Error("Missing synthetic form.");
        const actions: string[] = [];
        form.dataset.actions = "";
        for (const event of ["input", "change", "click", "submit"]) {
          form.addEventListener(event, (action) => {
            if (action.type === "submit") action.preventDefault();
            const target = action.target;
            if (target instanceof HTMLElement) {
              actions.push(`${action.type}:${target.id}`);
              form.dataset.actions = actions.join(" ");
            }
          });
        }
        document.addEventListener("securitypolicyviolation", (event) => {
          actions.push(event.violatedDirective);
          form.dataset.actions = actions.join(" ");
        });
      });
      const manualState = () =>
        page.locator("[data-manual]").evaluateAll((controls) =>
          controls.map((control) => {
            if (control instanceof HTMLInputElement)
              return [control.value, control.checked];
            if (control instanceof HTMLSelectElement)
              return Array.from(control.selectedOptions, ({ value }) => value);
            return control.textContent;
          }),
        );
      const before = await manualState();
      expect(before).toHaveLength(2);

      // The harness opens the panel as an extension tab. Query only the
      // locally served fixture and keep its actual tab ID bound throughout.
      const panel = await context.newPage();
      await panel.goto(
        `chrome-extension://${new URL(worker.url()).hostname}/sidepanel.html`,
      );
      await panel.evaluate(async (fixtureUrl) => {
        const query = chrome.tabs.query.bind(chrome.tabs);
        const fixtureQuery = { url: "http://127.0.0.1:8765/*" };
        const tabId = (await query(fixtureQuery)).find(
          (tab) => tab.url === fixtureUrl,
        )?.id;
        if (tabId === undefined) throw Error("Missing synthetic fixture tab.");
        chrome.tabs.query = (async () =>
          (await query(fixtureQuery)).filter(
            (tab) => tab.id === tabId,
          )) as typeof query;
      }, url);
      for (const label of ["Passphrase", "Confirm passphrase"])
        await panel
          .getByLabel(label, { exact: true })
          .fill("synthetic ATS fixture passphrase");
      await panel
        .getByRole("button", { name: "Create encrypted memory" })
        .click();
      await panel.getByText("Applicant memory", { exact: true }).click();
      for (const [question, answer] of [fixture.approved, fixture.unapproved]) {
        await panel.locator("#question").fill(question);
        await panel.locator("#answer").fill(answer);
        await panel.locator("#remember").click();
      }
      await panel.locator("#scan").click();

      const fields = panel.locator("#fields article");
      const row = (label: string) =>
        fields.filter({
          has: panel
            .getByText(label, { exact: true })
            .or(panel.getByText(`${label} *`, { exact: true })),
        });
      const approval = (label: string) =>
        row(label).getByRole("checkbox", { name: "Approve this exact answer" });
      await expect(row(fixture.existing[0])).toContainText("existing");
      for (const label of [
        fixture.protected,
        fixture.custom,
        "Résumé upload",
      ]) {
        await expect(row(label)).toContainText("manual");
        await expect(approval(label)).toHaveCount(0);
      }
      await expect(row(fixture.unknown)).toContainText("unknown");
      await expect(approval(fixture.unknown)).toHaveCount(0);
      await expect(approval(fixture.unapproved[0])).not.toBeChecked();
      const approved = approval(fixture.approved[0]);
      await expect(row(fixture.approved[0]).locator("p")).toHaveText(
        fixture.approved[2],
      );
      await expect(approved).not.toBeChecked();
      const form = page.locator("form");
      await expect(form).toHaveAttribute("data-actions", "");
      await approved.check();
      if (fixture.platform === "workday") {
        await form.evaluate((element) => {
          const question = document.createElement("label");
          question.append(
            "Updated application question ",
            document.createElement("input"),
          );
          element.append(question);
        });
        await expect(row("Updated application question")).toContainText(
          "unknown",
        );
        await expect(approved).toBeChecked();
      }
      await expect(form).toHaveAttribute("data-actions", "");
      await panel.locator("#fill").click();

      await expect(panel.locator("#status")).toContainText(
        "Filled 1 approved fields.",
      );
      await expect(page.locator("#approved")).toHaveValue(fixture.approved[2]);
      await expect(page.locator("#unapproved")).toBeEmpty();
      await expect(page.locator("#existing")).toHaveValue(fixture.existing[1]);
      await expect(page.locator("#unknown")).toBeEmpty();
      await expect(page.locator("#resume")).toBeEmpty();
      expect(await manualState()).toEqual(before);
      await expect(form).toHaveAttribute(
        "data-actions",
        "input:approved change:approved",
      );
      expect(filePickers).toBe(0);
      expect(page.url()).toBe(url);
    } finally {
      await context?.close();
      await rm(copy, { recursive: true, force: true });
    }
  });
}
