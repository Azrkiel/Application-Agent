import { expect, test, chromium, type BrowserContext } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const passphrase = "synthetic applicant passphrase";
const fixture = "http://127.0.0.1:8765/demo-application.html";

async function createLifecycleBrowser() {
  const root = await mkdtemp(join(tmpdir(), "application-agent-lifecycle-"));
  const extension = join(root, "extension");
  const profile = join(root, "browser");
  await cp(resolve("apps/extension/.output/chrome-mv3"), extension, {
    recursive: true,
  });
  const manifestPath = join(extension, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*"];
  await writeFile(manifestPath, JSON.stringify(manifest));

  let browser: BrowserContext | undefined;

  async function open(application: string) {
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
    const page = await browser.newPage();
    await page.goto(fixture + "?job=" + application);
    await page.evaluate(() => {
      const form = document.querySelector("form");
      const label = document.createElement("label");
      label.textContent = "Employment job title";
      label.append(document.createElement("input"));
      form?.append(label);
      const prefilled = document.createElement("label");
      prefilled.textContent = "Current city";
      const city = document.createElement("input");
      city.value = "Manually entered city";
      prefilled.append(city);
      form?.append(prefilled);
      const organization = document.createElement("label");
      organization.textContent = "Employment organization";
      const options = document.createElement("select");
      options.add(new Option("Choose an organization", ""));
      options.add(new Option("North Workshop", "north-workshop"));
      organization.append(options);
      form?.append(organization);
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        document.body.dataset.submitted = "yes";
      });
    });
    const panel = await browser.newPage();
    await panel.goto(
      "chrome-extension://" +
        new URL(worker.url()).hostname +
        "/sidepanel.html",
    );
    await panel.evaluate(async (url) => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      const fixtureQuery = { url: "http://127.0.0.1:8765/*" };
      const tabId = (await query(fixtureQuery)).find(
        (tab) => tab.url === url,
      )?.id;
      if (tabId === undefined)
        throw Error("Fixture application tab not found.");
      chrome.tabs.query = (async () =>
        (await query(fixtureQuery)).filter(
          (tab) => tab.id === tabId,
        )) as typeof query;
    }, page.url());
    return { panel, page };
  }

  return {
    open,
    close: async () => browser?.close(),
    dispose: async () => {
      await browser?.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("imports evidence, fills approved answers, exports a résumé, and reuses only global memory after restart", async () => {
  test.skip(
    process.env.AA_TEST_PROTOTYPE === "1",
    "The historical prototype has no encrypted lifecycle.",
  );
  test.setTimeout(65000);
  const { open, close, dispose } = await createLifecycleBrowser();

  try {
    const { page, panel } = await open("first");
    await panel.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await panel
      .getByLabel("Confirm passphrase", { exact: true })
      .fill(passphrase);
    await panel
      .getByRole("button", { name: "Create encrypted memory" })
      .click();

    await panel
      .getByText("Import résumé and writing samples", { exact: true })
      .click();
    await panel
      .getByLabel("Document", { exact: true })
      .setInputFiles("tests/fixtures/synthetic-jordan.pdf");
    await panel.getByLabel(/Allow excerpts from this document/).check();
    await panel.getByRole("button", { name: "Import document" }).click();
    await expect(
      panel.getByRole("blockquote").filter({ hasText: "Jordan Example" }),
    ).toBeVisible();
    await panel.getByLabel("What question does it answer?").fill("Full name");
    await panel
      .getByRole("button", { name: "Confirm for all applications" })
      .click();
    await expect(
      panel.getByRole("blockquote").filter({ hasText: "Experience" }),
    ).toBeVisible();
    await panel.getByRole("button", { name: "Decline excerpt" }).click();
    await expect(
      panel
        .getByRole("blockquote")
        .filter({ hasText: "- I designed a CAD bracket." }),
    ).toBeVisible();
    await panel
      .getByLabel("What question does it answer?")
      .fill("CAD experience");
    await panel
      .locator("textarea[name=candidate]")
      .fill("I designed a CAD bracket.");
    await panel
      .getByLabel("Permit this fact in reviewed model prompts.")
      .check();
    await panel
      .getByRole("button", { name: "Confirm for all applications" })
      .click();
    await panel.getByLabel("Document type").selectOption("essay");
    await panel
      .getByLabel("Document", { exact: true })
      .setInputFiles("tests/fixtures/synthetic-essay.txt");
    await panel.getByLabel("I wrote this essay.").check();
    await panel.getByLabel(/Allow excerpts from this document/).check();
    await panel.getByRole("button", { name: "Import document" }).click();
    await expect(panel.getByLabel("Extracted source text")).toHaveValue(
      /The bracket still scraped/,
    );

    await panel.getByLabel("Document type").selectOption("resume");
    await panel.getByLabel("Document", { exact: true }).setInputFiles({
      name: "synthetic-role.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Workshop Technician"),
    });
    await panel.getByRole("button", { name: "Import document" }).click();
    await panel
      .getByLabel("What question does it answer?")
      .fill("Workshop role");
    await panel
      .getByRole("button", { name: "Confirm for all applications" })
      .click();
    await panel.getByText("Experience library", { exact: true }).click();
    await panel.getByRole("button", { name: "Add experience" }).click();
    await panel.getByRole("button", { name: "Edit role or title" }).click();
    await panel
      .locator("select[name=factId]")
      .selectOption({ label: "Workshop Technician" });
    await panel.getByRole("button", { name: "Link confirmed fact" }).click();
    await expect(
      panel
        .getByRole("blockquote")
        .filter({ hasText: "synthetic-role.txt" })
        .filter({ visible: true }),
    ).toContainText("Workshop Technician");

    await panel.getByLabel("Document", { exact: true }).setInputFiles({
      name: "synthetic-organization.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("North Workshop"),
    });
    await panel.getByRole("button", { name: "Import document" }).click();
    await panel
      .getByLabel("What question does it answer?")
      .fill("Workshop organization");
    await panel
      .getByRole("button", { name: "Confirm for all applications" })
      .click();
    await panel.getByRole("button", { name: "Edit organization" }).click();
    await panel.locator("select[name=factId]").selectOption({
      label: "North Workshop",
    });
    await panel.getByRole("button", { name: "Link confirmed fact" }).click();

    await panel
      .getByText("Applicant interview and story bank", { exact: true })
      .click();
    const interviewForm = panel.locator("form").filter({
      has: panel.getByRole("button", { name: "Confirm and save answer" }),
    });
    await interviewForm
      .locator("textarea[name=answer]")
      .fill("interview@example.test");
    await interviewForm
      .getByRole("button", { name: "Confirm and save answer" })
      .click();
    await expect(
      panel.getByText("Answer confirmed and saved.", { exact: true }),
    ).toBeVisible();
    const skipInterview = interviewForm.getByRole("button", {
      name: "Skip",
      exact: true,
    });
    for (let step = 0; step < 20 && (await skipInterview.count()); step++) {
      const previous = await interviewForm
        .locator("textarea")
        .evaluate((element) => element.closest("label")?.textContent);
      await skipInterview.click();
      await expect
        .poll(() =>
          interviewForm
            .locator("textarea")
            .evaluateAll(
              (elements) => elements[0]?.closest("label")?.textContent ?? null,
            ),
        )
        .not.toBe(previous);
    }
    await expect(panel.getByText("No questions are pending.")).toBeVisible();

    await page.evaluate(() => {
      const label = document.createElement("label");
      label.textContent = "Résumé upload";
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".pdf,.docx";
      label.append(input);
      document.querySelector("form")?.append(label);
    });
    await panel.locator("#scan").click();
    const fields = panel.locator("#fields");
    await expect(fields).toContainText("Jordan Example");
    const role = fields.locator("article").filter({
      has: panel.getByText("Employment job title", { exact: true }),
    });
    const approveRole = role.getByRole("checkbox", {
      name: "Approve this exact answer",
    });
    const organization = fields.locator("article").filter({
      has: panel.getByText("Employment organization", { exact: true }),
    });
    const approveOrganization = organization.getByRole("checkbox", {
      name: "Approve this exact answer",
    });
    await expect(organization.getByRole("blockquote")).toContainText(
      "synthetic-organization.txt",
    );
    await expect(organization.getByRole("blockquote")).toContainText(
      "North Workshop",
    );
    await expect(approveOrganization).not.toBeChecked();
    await expect(role).toContainText("Workshop Technician");
    await expect(role.getByRole("blockquote")).toContainText(
      "synthetic-role.txt",
    );
    await expect(approveRole).toHaveAccessibleDescription(
      "Employment job title",
    );
    await approveRole.focus();
    await expect(approveRole).toBeFocused();
    await panel.keyboard.press("Space");
    await expect(approveRole).toBeChecked();
    await panel.getByText("Applicant memory", { exact: true }).click();
    const roleReuse = panel.locator("#facts > section").filter({
      hasText: "Workshop Technician",
    });
    await roleReuse
      .getByLabel("Change reuse scope")
      .selectOption("application");
    await roleReuse
      .getByRole("button", { name: "Confirm reuse change" })
      .click();
    await expect(approveRole).toHaveCount(0);
    await expect(panel.locator("#fill")).toBeDisabled();
    await expect(page.getByLabel("Employment job title")).toBeEmpty();
    await panel.getByRole("button", { name: "Edit role or title" }).click();
    await panel.locator("select[name=factId]").selectOption({
      label: "Workshop Technician",
    });
    await panel.getByRole("button", { name: "Link confirmed fact" }).click();
    await expect(approveRole).toBeVisible();
    await expect(approveRole).not.toBeChecked();
    await expect(
      fields
        .getByRole("region", { name: "Answer evidence" })
        .filter({
          hasText: "Jordan Example",
        })
        .getByRole("blockquote"),
    ).toContainText("Jordan Example");

    const email = fields
      .locator("article")
      .filter({ hasText: "Email address" });
    await expect(fields.locator('textarea[name="answer"]:visible')).toHaveCount(
      1,
    );
    await expect(email.locator("textarea[name=answer]")).toBeVisible();
    await email.locator("textarea[name=answer]").fill("jordan@example.test");
    await email.getByRole("combobox").selectOption("global");
    await email.getByRole("button", { name: "Review answer" }).click();
    const emailPreview = email.getByRole("region", { name: "Fact to confirm" });
    await expect(emailPreview).toContainText("jordan@example.test");
    await expect(emailPreview).toContainText("All applications");
    await expect(page.getByLabel("Email address")).toBeEmpty();
    await email.getByRole("button", { name: "Confirm and remember" }).click();
    await expect(email).toContainText("jordan@example.test");

    const phone = fields.locator("article").filter({ hasText: "Phone number" });
    await phone.locator("textarea[name=answer]").fill("555-0101");
    await phone.getByRole("combobox").selectOption("application");
    await phone.getByRole("button", { name: "Review answer" }).click();
    await expect(
      phone.getByRole("region", { name: "Fact to confirm" }),
    ).toContainText("This application only");
    await phone.getByRole("button", { name: "Confirm and remember" }).click();
    await expect(phone).toContainText("555-0101");

    const university = fields
      .locator("article")
      .filter({ hasText: "University" });
    await university
      .locator("textarea[name=answer]")
      .fill("Discarded University");
    await university.getByRole("button", { name: "Review answer" }).click();
    await university.getByRole("button", { name: "Decline to answer" }).click();
    await expect(university).toContainText("Question declined");
    const github = fields.locator("article").filter({ hasText: "GitHub URL" });
    await github.getByRole("button", { name: "Skip question" }).click();
    await expect(github).toContainText("Question skipped");
    await expect(panel.locator("#facts")).not.toContainText(
      "Discarded University",
    );

    await panel.getByText("Draft a written response", { exact: true }).click();
    await panel
      .getByLabel("Writing question")
      .selectOption({ label: "Experience with CAD (150 words or fewer)" });
    await panel.getByLabel("This application allows assisted writing.").check();
    await panel.getByRole("button", { name: "Draft locally" }).click();
    await expect(
      panel.getByRole("heading", { name: "Draft for review" }),
    ).toBeVisible();
    await panel.getByLabel("Draft method").selectOption("outbound");
    await panel
      .getByText("Review writing sample and style", { exact: true })
      .click();
    const styleNotes = panel.getByLabel(
      "Style notes for this handoff (optional)",
    );
    const handoff = panel.getByLabel("Review and copy to ChatGPT manually");
    const preparePrompt = panel.getByRole("button", {
      name: "Prepare outbound prompt",
    });
    await styleNotes.fill("Use short sentences.");
    await preparePrompt.click();
    await expect(handoff).toHaveValue(/Use short sentences\./);
    await styleNotes.fill("Keep the short opening sentence.");
    await expect(handoff).toHaveCount(0);
    await panel
      .getByLabel("Permitted writing sample")
      .selectOption({ label: "synthetic-essay.txt" });
    await expect(
      panel
        .getByRole("blockquote")
        .filter({ hasText: "The bracket still scraped." }),
    ).toBeVisible();
    await expect(styleNotes).toHaveValue("Keep the short opening sentence.");
    await preparePrompt.click();
    const prompt = await handoff.inputValue();
    const packet = JSON.parse(prompt.split("\n\nDATA\n\n").at(-1)!);
    expect(packet.evidence).toHaveLength(1);
    expect(prompt).toContain("Application Agent writing skill v1");
    expect(prompt).toContain("Keep the short opening sentence.");
    expect(packet.writingSamples).toEqual([
      expect.stringContaining("The bracket still scraped."),
    ]);
    expect(packet.evidence[0].quote).toBe("I designed a CAD bracket.");
    expect(prompt).not.toContain("jordan@example.test");

    const connectionId = "f".repeat(32);
    const login =
      "https://auth.openai.com/api/accounts/authorize?state=fixture";
    const providerCalls: string[] = [];
    await panel.evaluate(() => {
      chrome.tabs.create = (async ({ url }: chrome.tabs.CreateProperties) => {
        document.body.dataset.testAuthorizationUrl = url;
        return {};
      }) as typeof chrome.tabs.create;
    });
    await panel.route("http://127.0.0.1:8000/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const cors = {
        "access-control-allow-origin": panel
          .url()
          .replace("/sidepanel.html", ""),
        "access-control-allow-methods": "POST",
        "access-control-allow-headers":
          "authorization,content-type,idempotency-key,x-application-agent-provider,x-application-agent-connection",
      };
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ headers: cors, status: 204 });
        return;
      }
      providerCalls.push(path);
      if (path === "/v1/chatgpt/connect") {
        await route.fulfill({ headers: cors, json: { url: login } });
      } else if (path === "/v1/provider/status") {
        await route.fulfill({
          headers: cors,
          json: {
            provider: "chatgpt",
            state: "connected",
            email: "synthetic@example.test",
            connectionId,
          },
        });
      } else if (path === "/v1/draft") {
        expect(route.request().headers()["x-application-agent-provider"]).toBe(
          "chatgpt",
        );
        expect(
          route.request().headers()["x-application-agent-connection"],
        ).toBe(connectionId);
        expect(route.request().postDataJSON()).toEqual(packet);
        await route.fulfill({
          headers: cors,
          json: {
            output: JSON.stringify({
              fieldId: packet.field.fieldId,
              evidence: packet.evidence,
              value: packet.evidence[0].quote,
              question: null,
            }),
          },
        });
      } else {
        await route.abort();
      }
    });
    await panel
      .getByLabel("Local authorization token")
      .fill("synthetic loopback token");
    const send = panel.getByRole("button", { name: "Send reviewed packet" });
    await expect(send).toBeDisabled();
    await panel.getByRole("button", { name: "Continue with ChatGPT" }).click();
    await expect(panel.locator("body")).toHaveAttribute(
      "data-test-authorization-url",
      login,
    );
    await panel.getByRole("button", { name: "Check connection" }).click();
    await expect(
      panel.getByText(
        "Connected to your ChatGPT plan as synthetic@example.test.",
      ),
    ).toBeVisible();
    expect(providerCalls).toEqual([
      "/v1/chatgpt/connect",
      "/v1/provider/status",
    ]);
    panel.once("dialog", async (dialog) => {
      expect(dialog.message()).toContain(
        "your ChatGPT plan (synthetic@example.test)",
      );
      await dialog.accept();
    });
    await send.click();
    await expect(
      panel.getByRole("heading", { name: "Draft for review" }),
    ).toBeVisible();
    expect(providerCalls.at(-1)).toBe("/v1/draft");
    await expect(
      page.getByLabel("Experience with CAD (150 words or fewer)"),
    ).toBeEmpty();

    const pasted = panel.getByLabel("Paste structured response");
    await pasted.fill(
      JSON.stringify({
        fieldId: packet.field.fieldId,
        evidence: packet.evidence,
        value: "I led 20 people on a CAD project.",
        question: null,
      }),
    );
    await panel
      .getByRole("button", { name: "Validate pasted response" })
      .click();
    await expect(
      panel.getByText("Draft contains unsupported text.", { exact: true }),
    ).toBeVisible();
    await pasted.fill(
      JSON.stringify({
        fieldId: packet.field.fieldId,
        evidence: packet.evidence,
        value: packet.evidence[0].quote,
        question: null,
      }),
    );
    await panel
      .getByRole("button", { name: "Validate pasted response" })
      .click();
    await expect(
      panel.getByRole("heading", { name: "Draft for review" }),
    ).toBeVisible();

    const cad = fields
      .locator("article")
      .filter({ hasText: "Experience with CAD" });
    const approveCad = cad.getByRole("checkbox", {
      name: "Approve this exact answer",
    });
    const reviewDraft = panel.getByRole("button", {
      name: "Review this answer for fill",
    });
    await reviewDraft.click();
    await approveCad.check();
    await expect(
      page.getByLabel("Experience with CAD (150 words or fewer)"),
    ).toBeEmpty();

    await panel
      .getByText("Revise with confirmed excerpts", { exact: true })
      .click();
    const revision = panel
      .locator("details")
      .filter({
        has: panel.getByRole("button", {
          name: "Validate revision and review exact text",
        }),
      })
      .last();
    await expect(revision.locator(".revision-preview")).toHaveText(
      "I designed a CAD bracket.",
    );
    await expect(revision.getByRole("status")).toContainText("5 of 150 words");
    const validateRevision = revision.getByRole("button", {
      name: "Validate revision and review exact text",
    });
    await revision
      .getByRole("checkbox", { name: "I designed a CAD bracket." })
      .uncheck();
    await expect(validateRevision).toBeDisabled();
    await expect(approveCad).toHaveCount(0);
    await expect(panel.locator("#fill")).toBeDisabled();
    await expect(
      panel.getByRole("heading", { name: "Draft for review" }),
    ).toHaveCount(0);
    await revision
      .getByRole("checkbox", { name: "I designed a CAD bracket." })
      .check();
    await validateRevision.click();

    await reviewDraft.click();
    await expect(approveCad).not.toBeChecked();
    await approveCad.check();
    const approveEmail = email.getByRole("checkbox", {
      name: /Approve this exact answer/,
    });
    await approveEmail.check();
    await email.getByRole("button", { name: "Reject answer" }).click();
    await expect(approveEmail).not.toBeChecked();
    await expect(email).toContainText("Answer rejected");
    await expect(page.getByLabel("Email address")).toBeEmpty();
    await approveEmail.check();
    await approveRole.check();
    await panel.locator("#fill").click();
    await expect(page.getByLabel("Email address")).toHaveValue(
      "jordan@example.test",
    );
    await expect(
      page.getByLabel("Experience with CAD (150 words or fewer)"),
    ).toHaveValue("I designed a CAD bracket.");
    await expect(page.getByLabel("Employment job title")).toHaveValue(
      "Workshop Technician",
    );
    const organizationControl = page.getByLabel("Employment organization");
    await expect(organizationControl).toHaveValue("");
    await approveOrganization.check();
    await panel.locator("#fill").click();
    await expect(organizationControl).toHaveValue("north-workshop");
    await expect(page.getByLabel("Full name")).toBeEmpty();
    await expect(page.getByLabel("Phone number")).toBeEmpty();
    await expect(page.getByLabel("University")).toBeEmpty();
    await expect(page.getByLabel("Current city")).toHaveValue(
      "Manually entered city",
    );
    await expect(page.getByLabel("Work authorization")).toHaveValue("");
    await expect(page.locator("body")).not.toHaveAttribute(
      "data-submitted",
      "yes",
    );

    panel.once("dialog", (dialog) => void dialog.accept());
    await panel
      .getByRole("button", { name: "Approve and save response" })
      .click();
    await panel.getByText("Saved written responses", { exact: true }).click();
    await expect(
      panel.getByRole("button", { name: "Download response" }),
    ).toBeVisible();
    await panel.getByLabel("Workspace").selectOption({ label: "Story bank" });
    await panel.getByRole("button", { name: "New story" }).click();
    for (const [question, answer, reuse] of [
      [
        "What was happening at the time?",
        "We tested a bracket prototype.",
        "global",
      ],
      [
        "What task or goal were you responsible for?",
        "Confidential fixture objective.",
        "never",
      ],
      [
        "What did you personally do?",
        "I tracked noise during testing.",
        "global",
      ],
    ]) {
      const detail = panel.getByLabel(question, { exact: true });
      await detail.fill(answer);
      await panel.getByLabel("Use of this detail").selectOption(reuse);
      await panel
        .getByRole("button", { name: "Confirm and save story detail" })
        .click();
      await expect(detail).toHaveCount(0);
    }

    const fileField = fields
      .locator("article")
      .filter({ hasText: "Résumé upload" });
    await expect(fileField).toContainText(
      "Choose your file directly in the application.",
    );
    const openExport = fileField.getByRole("button", {
      name: "Open résumé export",
    });
    await openExport.focus();
    await panel.keyboard.press("Enter");
    await expect(
      panel.getByText("Tailor and export a résumé", { exact: true }),
    ).toBeFocused();
    await expect(page.getByLabel("Résumé upload")).toHaveValue("");
    await panel
      .getByLabel("Original résumé")
      .selectOption({ label: "synthetic-jordan.pdf" });
    await panel
      .getByLabel("Job posting", { exact: true })
      .fill("Requirements\n- Experience designing CAD brackets");
    const selectStory = panel
      .getByRole("group", { name: "Interview stories" })
      .getByRole("checkbox", { name: "Story 1" });
    await selectStory.check();
    await panel.getByRole("button", { name: "Build review pack" }).click();
    const reviewDocument = panel.getByLabel("Review document");
    await expect(reviewDocument).toHaveValue(/Interview Readiness Pack/);
    await expect(reviewDocument).toHaveValue(/Story 1 · Incomplete/);
    await expect(reviewDocument).toHaveValue(
      /I tracked noise during testing.*applicant confirmation/,
    );
    await expect(reviewDocument).toHaveValue(/task: Missing/);
    await expect(reviewDocument).not.toHaveValue(
      /Confidential fixture objective/,
    );
    await expect(panel.getByLabel("ATS résumé")).not.toHaveValue(
      /I tracked noise during testing/,
    );
    await panel
      .getByRole("button", { name: "Approve exact documents" })
      .click();
    let approvedPdf:
      | { name: string; mimeType: string; buffer: Buffer }
      | undefined;
    for (const extension of ["PDF", "DOCX"]) {
      const download = panel.waitForEvent("download");
      await panel
        .getByRole("button", { name: "Download résumé " + extension })
        .click();
      const exported = await download;
      expect(exported.suggestedFilename()).toMatch(
        new RegExp("\\." + extension.toLowerCase() + "$"),
      );
      if (extension === "PDF") {
        const exportedPath = await exported.path();
        expect(exportedPath).toBeTruthy();
        approvedPdf = {
          name: exported.suggestedFilename(),
          mimeType: "application/pdf",
          buffer: await readFile(exportedPath!),
        };
      }
    }

    const reviewDownload = panel.waitForEvent("download");
    await panel.getByRole("button", { name: "Download review pack" }).click();
    const reviewPath = await (await reviewDownload).path();
    expect(reviewPath).toBeTruthy();
    const reviewText = await readFile(reviewPath!, "utf8");
    expect(reviewText).toContain("I tracked noise during testing.");
    expect(reviewText).not.toContain("Confidential fixture objective.");
    await selectStory.uncheck();
    await expect(
      panel.getByRole("button", { name: "Download review pack" }),
    ).toHaveCount(0);

    expect(approvedPdf).toBeTruthy();
    await page.getByLabel("Résumé upload").setInputFiles(approvedPdf!);
    await expect(page.getByLabel("Résumé upload")).toHaveValue(/\.pdf$/i);
    await expect(page.locator("body")).not.toHaveAttribute(
      "data-submitted",
      "yes",
    );

    await close();
    const second = await open("second");
    await second.panel
      .getByLabel("Passphrase", { exact: true })
      .fill(passphrase);
    await second.panel.getByRole("button", { name: "Unlock memory" }).click();
    await second.panel.locator("#scan").click();
    await expect(second.panel.locator("#fields")).toContainText(
      "jordan@example.test",
    );
    await expect(second.panel.locator("#fields")).not.toContainText("555-0101");
    await expect(second.panel.locator("#fields")).not.toContainText(
      "Workshop Technician",
    );
    await expect(second.page.getByLabel("Employment job title")).toBeEmpty();
    await expect(second.page.getByLabel("Employment organization")).toHaveValue(
      "",
    );
    await expect(second.page.getByLabel("Email address")).toBeEmpty();

    const secondEmail = second.panel
      .locator("#fields article")
      .filter({ hasText: "Email address" });
    await secondEmail
      .getByRole("checkbox", { name: /Approve this exact answer/ })
      .check();
    await second.panel.getByText("Applicant memory", { exact: true }).click();
    const storedEmail = second.panel
      .locator("#facts article")
      .filter({ hasText: "jordan@example.test" });
    await storedEmail
      .locator("textarea[name=answer]")
      .fill("corrected@example.test");
    await storedEmail
      .getByRole("button", { name: "Confirm correction" })
      .click();
    await expect(secondEmail).toContainText("corrected@example.test");
    await expect(second.panel.locator("#fill")).toBeDisabled();

    const reuseEditor = second.panel.locator("#facts > section").filter({
      hasText: "corrected@example.test",
    });
    const reuseScope = reuseEditor.getByLabel("Change reuse scope");
    async function changeFixtureStep(job: string) {
      const marker = "Fixture step " + job;
      await second.page.evaluate(
        ({ job, marker }) => {
          history.pushState(null, "", "?job=" + job);
          document.querySelector("#fixture-step")?.remove();
          const label = document.createElement("label");
          label.id = "fixture-step";
          label.textContent = marker;
          label.append(document.createElement("input"));
          document.querySelector("form")?.append(label);
        },
        { job, marker },
      );
      await expect(second.panel.locator("#fields")).toContainText(marker);
    }
    await reuseScope.selectOption("application");
    await changeFixtureStep("third");
    await expect(reuseScope).toHaveValue("keep");
    await changeFixtureStep("second");
    await expect(secondEmail).toContainText("corrected@example.test");
    await reuseScope.selectOption("application");
    await reuseEditor
      .getByRole("button", { name: "Confirm reuse change" })
      .click();
    await expect(reuseEditor).toContainText("This application only");
    await changeFixtureStep("third");
    await expect(secondEmail).toContainText("I do not know the answer.");
    await changeFixtureStep("second");
    await expect(secondEmail).toContainText("corrected@example.test");

    const encryptedDownload = second.panel.waitForEvent("download");
    await second.panel
      .getByRole("button", { name: "Export encrypted backup" })
      .click();
    const backup = await (await encryptedDownload).path();
    expect(await readFile(backup, "utf8")).not.toContain(
      "corrected@example.test",
    );

    second.panel.once("dialog", (dialog) => void dialog.accept());
    await second.panel.getByRole("button", { name: "Delete vault" }).click();
    await expect(
      second.panel.getByRole("button", { name: "Create encrypted memory" }),
    ).toBeVisible();
    await second.panel
      .getByText("Restore encrypted backup", { exact: true })
      .click();
    await second.panel
      .getByLabel("Encrypted backup", { exact: true })
      .setInputFiles(backup);
    await second.panel.getByLabel("Backup passphrase").fill(passphrase);
    await second.panel.getByRole("button", { name: "Preview backup" }).click();
    await second.panel
      .getByRole("button", { name: "Restore this vault" })
      .click();
    await second.panel.locator("#scan").click();
    await expect(second.panel.locator("#fields")).toContainText(
      "corrected@example.test",
    );
    await expect(second.panel.locator("#fields")).not.toContainText("555-0101");
    await expect(second.page.locator("body")).not.toHaveAttribute(
      "data-submitted",
      "yes",
    );
    await second.panel.getByRole("button", { name: "Lock memory" }).click();
    await second.panel
      .getByText("Restore encrypted backup", { exact: true })
      .click();
    await second.panel
      .getByLabel("Encrypted backup", { exact: true })
      .setInputFiles(backup);
    await second.panel.getByLabel("Backup passphrase").fill(passphrase);
    await second.panel.getByRole("button", { name: "Preview backup" }).click();
    await second.panel
      .getByRole("button", { name: "Restore as separate copy" })
      .click();
    await second.panel.locator("#scan").click();
    await expect(second.panel.locator("#fields")).toContainText(
      "corrected@example.test",
    );
    await expect(second.panel.locator("#fields")).not.toContainText("555-0101");
    await second.panel.getByRole("button", { name: "Lock memory" }).click();
    await expect(second.panel.locator("select[name=owner] option")).toHaveCount(
      2,
    );
  } finally {
    await dispose();
  }
});

test("resumes onboarding and corrects the same applicant record after restart", async () => {
  test.skip(
    process.env.AA_TEST_PROTOTYPE === "1",
    "The historical prototype has no encrypted onboarding.",
  );
  const { open, close, dispose } = await createLifecycleBrowser();

  try {
    const { panel } = await open("onboarding");
    await panel.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await panel
      .getByLabel("Confirm passphrase", { exact: true })
      .fill(passphrase);
    await panel
      .getByRole("button", { name: "Create encrypted memory" })
      .click();

    await panel
      .getByText("Import résumé and writing samples", { exact: true })
      .click();
    await panel.getByLabel("Document", { exact: true }).setInputFiles({
      name: "synthetic-contact.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Jordan Example"),
    });
    await panel.getByRole("button", { name: "Import document" }).click();
    await panel.getByLabel("What question does it answer?").fill("Full name");
    await panel
      .getByRole("button", { name: "Confirm for all applications" })
      .click();

    const interviewSummary = "Applicant interview and story bank";
    const interview = (p: typeof panel) =>
      p.locator("details").filter({
        has: p.locator("summary").getByText(interviewSummary, { exact: true }),
      });
    await panel.getByText(interviewSummary, { exact: true }).click();
    const first = interview(panel);
    await first
      .getByLabel("What email address do you use for applications?")
      .fill("onboarding@example.test");
    await first
      .getByRole("button", { name: "Confirm and save answer" })
      .click();
    await expect(
      first.getByLabel(/What education or qualification/),
    ).toBeVisible();
    await first.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(first.getByLabel(/What job title/)).toBeVisible();
    await first.getByRole("button", { name: "Decline", exact: true }).click();
    await first
      .getByLabel(/What did you personally do on a project/)
      .fill("Unconfirmed synthetic draft");
    await first.getByRole("button", { name: "Pause interview" }).click();
    await expect(
      first.getByLabel(/What did you personally do on a project/),
    ).toHaveCount(0);
    await first.getByRole("button", { name: "Resume interview" }).click();
    await expect(
      first.getByLabel(/What did you personally do on a project/),
    ).toBeEmpty();
    await first.getByRole("button", { name: "Pause interview" }).click();

    await close();
    const second = await open("review");
    const review = second.panel;
    await review.getByLabel("Passphrase", { exact: true }).fill(passphrase);
    await review.getByRole("button", { name: "Unlock memory" }).click();
    await review.getByText(interviewSummary, { exact: true }).click();
    const resumed = interview(review);
    await resumed.getByText("Onboarding progress", { exact: true }).click();
    await expect(
      resumed.getByText("Contact name · Confirmed", { exact: true }),
    ).toBeVisible();
    await expect(
      resumed.getByText("Contact email · Confirmed", { exact: true }),
    ).toBeVisible();
    await expect(
      resumed.getByText("Education · Skipped", { exact: true }),
    ).toBeVisible();
    await expect(
      resumed.getByText("Employment · Declined", { exact: true }),
    ).toBeVisible();
    await expect(
      resumed.getByText("Projects · Needs an answer", { exact: true }),
    ).toBeVisible();
    await expect(resumed.locator('textarea[name="answer"]')).toHaveCount(1);
    await expect(
      resumed.getByLabel(/What did you personally do on a project/),
    ).toBeEmpty();

    await review.getByRole("button", { name: "Scan page" }).click();
    const name = review
      .locator("#fields article")
      .filter({ hasText: "Full name" });
    const email = review
      .locator("#fields article")
      .filter({ hasText: "Email address" });
    const approveName = name.getByRole("checkbox", {
      name: "Approve this exact answer",
    });
    await expect(name).toContainText("Jordan Example");
    await expect(email).not.toContainText("onboarding@example.test");
    await approveName.check();

    await review.getByText("Applicant memory", { exact: true }).click();
    const savedFact = (answer: string) =>
      review
        .locator("#facts article")
        .filter({ has: review.getByText(answer, { exact: true }) });
    const original = savedFact("Jordan Example");
    const originalExcerpt = await original.locator("blockquote").innerText();

    await review.locator("#question").fill("Full name");
    await review.locator("#answer").fill("Conflict Example");
    const remember = review
      .locator("form")
      .filter({ has: review.locator("#remember") });
    await remember.getByLabel("Remember for").selectOption("application");
    await remember
      .getByRole("button", { name: "Confirm and save fact" })
      .click();
    await expect(name).toContainText("Stored answers conflict");
    await expect(approveName).toHaveCount(0);
    await expect(review.locator("#fill")).toBeDisabled();
    await expect(second.page.getByLabel("Full name")).toBeEmpty();

    const conflict = savedFact("Conflict Example");
    await expect(conflict).toContainText("This application only");
    review.once("dialog", (dialog) => void dialog.accept());
    await conflict.getByRole("button", { name: "Delete fact" }).click();
    await expect(conflict).toHaveCount(0);
    await expect(approveName).not.toBeChecked();
    await approveName.check();

    await original.getByLabel("Correct answer").fill("Jordan Sample");
    await original.getByRole("button", { name: "Confirm correction" }).click();
    const corrected = savedFact("Jordan Sample");
    await expect(corrected).toContainText("All applications");
    await expect(corrected).toContainText("Confirmed by the applicant");
    await expect(corrected.locator(":scope > blockquote")).toHaveCount(0);
    await corrected.getByText("Previous values and sources").click();
    await expect(corrected.locator("blockquote")).toHaveText(originalExcerpt, {
      useInnerText: true,
    });
    await expect(name).toContainText("Jordan Sample");
    await expect(approveName).not.toBeChecked();
    await expect(review.locator("#fill")).toBeDisabled();

    const interviewEmail = savedFact("onboarding@example.test");
    await interviewEmail
      .getByLabel("Correct answer")
      .fill("corrected-onboarding@example.test");
    await interviewEmail
      .getByRole("button", { name: "Confirm correction" })
      .click();
    await expect(savedFact("corrected-onboarding@example.test")).toContainText(
      "This interview question only",
    );
    await expect(
      resumed.getByText("Contact email · Confirmed", { exact: true }),
    ).toBeVisible();
    await expect(email).not.toContainText("corrected-onboarding@example.test");

    await approveName.check();
    await review.getByRole("button", { name: "Fill approved" }).click();
    await expect(second.page.getByLabel("Full name")).toHaveValue(
      "Jordan Sample",
    );
    await expect(second.page.getByLabel("Email address")).toBeEmpty();
    await second.page.reload();
    await review.getByRole("button", { name: "Scan page" }).click();
    await expect(approveName).not.toBeChecked();

    review.once("dialog", (dialog) => void dialog.dismiss());
    await corrected.getByRole("button", { name: "Delete fact" }).click();
    await expect(corrected).toBeVisible();
    review.once("dialog", (dialog) => void dialog.accept());
    await corrected.getByRole("button", { name: "Delete fact" }).click();
    await expect(corrected).toHaveCount(0);
    await expect(
      resumed.getByText("Contact name · Needs an answer", { exact: true }),
    ).toBeVisible();
    await expect(name).toContainText("I do not know the answer.");
    await expect(name).not.toContainText("Jordan Example");
    await expect(second.page.getByLabel("Full name")).toBeEmpty();
    await expect(second.page.getByLabel("Email address")).toBeEmpty();
    await expect(second.page.locator("body")).not.toHaveAttribute(
      "data-submitted",
      "yes",
    );
  } finally {
    await dispose();
  }
});
