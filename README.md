# Application Agent

Application Agent is a local-first Chrome extension for job applications. It stores information you confirm in an encrypted vault and proposes answers you can review against their source. You decide which eligible answers to fill and submit the application yourself.

## Install the development build

Use desktop Chrome or Chromium 116 or later, Node.js 24, and pnpm 11.25.0. Python and uv are needed for the optional API and repository tests.

```sh
pnpm install --frozen-lockfile
pnpm build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `apps/extension/.output/chrome-mv3`. If you have the Chrome ZIP from CI, unzip it and select the directory containing `manifest.json`.
3. Click **Application Agent** on Chrome's toolbar, then create and unlock an encrypted vault. Keep the passphrase and an encrypted backup somewhere you can recover them.
4. Import a résumé and any essay you wrote. Confirm résumé excerpts one at a time and choose what question each excerpt answers. Use the interview and story bank to record details your documents omit. The experience library can link facts to roles and dates while retaining their evidence and reuse scope.
5. Open the application page and click the extension toolbar icon to grant access. In the side panel, select **Scan page**. The panel refreshes as the authorized application changes. Review each proposed value and check the box for each exact answer you want to fill.
6. Use **Draft a written response** to review confirmed excerpts, revise their selection and order, or prepare a manual ChatGPT handoff with an optional approved writing sample and style notes. Use **Tailor and export a résumé** to build a role-fit and interview pack, select supported stories, and download the approved résumé in PDF or DOCX.
7. For a résumé file input, **Open résumé export** takes you to the download controls. Select the downloaded file directly on the application page.

Try the extension with the synthetic fixture before using it on an application.

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory prototype
```

Open `http://127.0.0.1:8765/demo-application.html`. The synthetic résumé and essay are in `tests/fixtures`.

## Privacy and provider choices

The extension uses an encrypted IndexedDB vault. It keeps confirmed facts, documents and backups protected with a passphrase. It locks on demand or after inactivity. Losing the passphrase makes an encrypted backup unrecoverable. A device or Chrome session with access to an unlocked vault can access its contents.

The extension requests access to the active tab when you use the toolbar action. The optional API requests loopback access when you choose to send a reviewed evidence packet. Chrome keeps this optional permission until you revoke it in the extension settings. Optional job-page badges request permissions separately for each supported ATS family and use only the URL. You can revoke badge permissions from the side panel.

Offline response drafts select literal confirmed excerpts. The manual handoff provides a prompt you can review and paste into ChatGPT, then validates the structured response on import. For connected drafting, the optional [local service](apps/api/README.md) defaults to **Continue with ChatGPT** so eligible users can authorize their plan for AI requests. To use separate OpenAI API billing, explicitly configure API-key mode on the local service. Review all outgoing text, since data sent to a provider becomes subject to that provider's retention policies.

Use the extension's backup and deletion controls to manage local data. If a backup belongs to an existing vault, restore it as a separate encrypted copy or unlock the original vault to review record differences. Choose which eligible backup versions to import. Records omitted by a backup stay in the current vault. Start a fresh review if the vault changes during reconciliation. Deleting a vault leaves independently saved backup files and data already sent to providers in place. This public repository uses synthetic applicant data exclusively.

## Development status

This branch contains a working development build with verified synthetic workflows. See the [verification report](docs/VERIFICATION.md) and the [task ledger](BUILD_PLAN.md) for supported controls, open milestones and pending release gates.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm --filter @application-agent/contracts schema:check
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
cd apps/api
uv sync --locked
uv run --locked pytest
```

[Architecture](docs/ARCHITECTURE.md) · [Agent specification](docs/AGENT_SPEC.md) · [Security and testing](docs/SECURITY_AND_TESTING.md) · [Repository instructions](AGENTS.md)
