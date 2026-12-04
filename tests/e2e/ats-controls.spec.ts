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

const hostedFixtures = {
  greenhouse: {
    url: "https://job-boards.greenhouse.io/synthetic/jobs/1234",
    manual: "Street address",
  },
  lever: {
    url: "https://jobs.lever.co/synthetic/01234567-89ab-4def-8123-456789abcdef/apply",
    manual: "Application reference",
  },
  ashby: {
    url: "https://jobs.ashbyhq.com/synthetic/01234567-89ab-4def-8123-456789abcdef/application",
    manual: "Attachment reference",
  },
  workday: {
    url: "https://synthetic.wd5.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1234/apply",
    manual: "Current location",
  },
};

test.skip(process.env.AA_TEST_PROTOTYPE === "1", "Requires encrypted memory.");

for (const fixture of cases) {
  const checksSession = fixture.platform === "greenhouse";
  const sessionDescription = checksSession
    ? " in the current tab and document"
    : "";
  test(`${fixture.platform} synthetic controls fill only the exact approved native answer${sessionDescription}`, async () => {
    const copy = await mkdtemp(join(tmpdir(), "application-agent-ats-"));
    let context: BrowserContext | undefined;
    try {
      const hosted = hostedFixtures[fixture.platform];
      const { url } = hosted;
      const origin = new URL(url).origin;
      const genericUrl = origin + "/synthetic-generic";
      await cp(resolve("apps/extension/.output/chrome-mv3"), copy, {
        recursive: true,
      });
      const manifestPath = join(copy, "manifest.json");
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      // The copied package can access only the routed fixture origin.
      manifest.host_permissions = [origin + "/*"];
      await writeFile(manifestPath, JSON.stringify(manifest));
      context = await chromium.launchPersistentContext("", {
        channel: "chromium",
        executablePath: process.env.AA_CHROMIUM_PATH || undefined,
        args: [
          "--disable-extensions-except=" + copy,
          "--load-extension=" + copy,
          "--host-resolver-rules=MAP * ~NOTFOUND",
        ],
      });
      const body = await readFile(
        `prototype/fixtures/ats/${fixture.platform}.html`,
        "utf8",
      );
      await context.route(/^https?:\/\//, (route) =>
        [url, genericUrl].includes(route.request().url())
          ? route.fulfill({ contentType: "text/html", body })
          : route.abort(),
      );
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker"));
      const page = await context.newPage();
      let filePickers = 0;
      page.on("filechooser", () => filePickers++);
      await context.addInitScript((fixtureOrigin) => {
        if (window.location.origin !== fixtureOrigin) return;
        document.addEventListener("DOMContentLoaded", () => {
          const form = document.querySelector("form");
          if (!form) return;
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
      }, origin);
      const response = await page.goto(url);
      expect(response?.status()).toBe(200);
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
      // locally served fixtures and use their actual tab IDs. Keep the first
      // fixture reachable when the extension tab itself is active.
      const panel = await context.newPage();
      await panel.goto(
        `chrome-extension://${new URL(worker.url()).hostname}/sidepanel.html`,
      );
      await panel.evaluate(
        async ({ fixtureUrl, fixtureOrigin }) => {
          const query = chrome.tabs.query.bind(chrome.tabs);
          const fixtureQuery = { url: fixtureOrigin + "/*" };
          const tabId = (await query(fixtureQuery)).find(
            (tab) => tab.url === fixtureUrl,
          )?.id;
          if (tabId === undefined)
            throw Error("Missing synthetic fixture tab.");
          chrome.tabs.query = (async () => {
            const tabs = await query(fixtureQuery);
            const active = tabs.find((tab) => tab.active);
            return active ? [active] : tabs.filter((tab) => tab.id === tabId);
          }) as typeof query;
        },
        { fixtureUrl: url, fixtureOrigin: origin },
      );
      for (const label of ["Passphrase", "Confirm passphrase"])
        await panel
          .getByLabel(label, { exact: true })
          .fill("synthetic ATS fixture passphrase");
      await panel
        .getByRole("button", { name: "Create encrypted memory" })
        .click();
      await panel.getByText("Applicant memory", { exact: true }).click();
      const facts = [fixture.approved, fixture.unapproved];
      for (const [question, answer] of facts) {
        await panel.locator("#question").fill(question);
        await panel.locator("#answer").fill(answer);
        await panel.locator("#remember").click();
      }
      await panel.locator("#question").fill(hosted.manual);
      await panel.locator("#answer").fill("Synthetic manual value");
      await panel.locator("#remember").click();
      if (checksSession) {
        await panel.locator("#question").fill("Middle name");
        await panel.locator("#answer").fill("Synthetic");
        await panel.locator("#remember").click();
      }
      if (checksSession) await page.bringToFront();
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
        hosted.manual,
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
      if (checksSession) {
        const status = panel.locator("#status");
        const fill = panel.locator("#fill");

        await page.reload();
        await expect(page).toHaveURL(url);
        await expect(status).toHaveText(
          "Application changed. Scan the current page.",
        );
        await expect(approved).toHaveCount(0);
        await expect(fill).toBeDisabled();
        await expect(form).toHaveAttribute("data-actions", "");

        await panel.locator("#scan").click();
        await expect(approved).not.toBeChecked();
        await expect(fill).toBeDisabled();
        await approved.check();

        const other = await context.newPage();
        await other.goto(url);
        await other.locator("#unapproved").evaluate((input) => {
          if (!(input instanceof HTMLInputElement))
            throw Error("Expected input.");
          input.value = "Entered in the second tab";
        });
        await other.bringToFront();
        await expect(status).toHaveText(
          "Application changed. Scan the current page.",
        );
        await expect(approved).toHaveCount(0);
        await expect(fill).toBeDisabled();
        await expect(other.locator("form")).toHaveAttribute("data-actions", "");

        await panel.locator("#scan").click();
        await expect(row(fixture.unapproved[0])).toContainText("existing");
        await expect(approved).not.toBeChecked();
        await expect(fill).toBeDisabled();
        await expect(other.locator("#approved")).toBeEmpty();
        await expect(other.locator("form")).toHaveAttribute("data-actions", "");
        await other.close();

        await page.bringToFront();
        await panel.locator("#scan").click();
        await expect(approved).not.toBeChecked();
        await expect(fill).toBeDisabled();
        await approved.check();
        await approval("Middle name").check();
        await page.locator("#approved").evaluate((input) => {
          input.addEventListener("input", () => {
            const other = document.querySelector<HTMLInputElement>("#late");
            if (other) other.value = "Site-entered value";
          });
        });
      }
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
      if (checksSession) {
        await expect(panel.locator("#status")).toContainText(
          "Field changed or already populated",
        );
        await expect(page.locator("#late")).toHaveValue("Site-entered value");
      }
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
      await expect(page.locator("[data-adapter]")).toBeEmpty();
      await page.goto(genericUrl);
      await panel.locator("#scan").click();
      await expect(row(hosted.manual)).toContainText("verified");
      await expect(approval(hosted.manual)).not.toBeChecked();
      await expect(page.locator("[data-adapter]")).toBeEmpty();
      await expect(page.locator("form")).toHaveAttribute("data-actions", "");
    } finally {
      await context?.close();
      await rm(copy, { recursive: true, force: true });
    }
  });
}
