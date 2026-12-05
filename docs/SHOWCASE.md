# Application Agent demo

Job applicants answer the same questions across application sites, often under a deadline. Application Agent keeps confirmed information in an encrypted local vault and shows the evidence for each proposed answer. Applicants can review a draft before sharing it with ChatGPT and approve each value before the extension fills it.

![An empty practice application beside the Application Agent review panel. The panel shows a synthetic name, its source, and an unchecked approval.](assets/application-agent-preview.png)

## Try the workflow

Use desktop Chrome or Chromium. [Build and load the extension](../README.md#install-the-development-build), then start the fixture server from the repository root.

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory prototype
```

1. Open the [practice application](http://127.0.0.1:8765/demo-application.html) and the Application Agent toolbar action. Create a disposable vault.
2. Open **Applicant memory**. Save the question `Full name` with the answer `Jordan Example`. Save a second fact for `CAD experience` using `I designed a CAD bracket.`
3. Select **Scan page**. The form stays blank while you review the proposed name and its source. Check **Approve this exact answer**, then select **Fill approved**. The name appears in the form. Work authorization and file selection are manual.
4. Open **Draft a written response** and choose the CAD question. Confirm that the practice application allows assisted writing and select **Draft locally**. Inspect the evidence, then choose **Review this answer for fill**. Approve the exact draft and select **Fill approved** to put it into the practice form.

## Where OpenAI fits

OpenAI Codex helped build and test the extension. Applicants can review a small set of confirmed excerpts and copy a structured drafting prompt into ChatGPT. The extension validates the returned text and its evidence before it can be approved for filling. The optional loopback companion also supports connected drafting through the OpenAI Responses API. [Connected drafting setup](../apps/api/README.md#optional-connected-drafting)

The browser scanner works on supported native controls outside its known ATS list. In a disposable browser on Tesla’s Personal Information step, the extension matched eight supported inputs and wrote one explicitly approved synthetic value with the browser offline. The verified demo uses synthetic data and keeps application submission manual. [Verification evidence](VERIFICATION.md#tesla-live-personal-information-step)
