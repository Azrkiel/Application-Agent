# Synthetic ATS forms

These HTML fixtures use fictional data and locally authored controls. The official documentation describes field semantics. The fixtures exercise those semantics with synthetic markup. Each form blocks network submission with `form-action 'none'`.

| Fixture | Approved native control | Adapter safeguard exercised on the recognized route | Source |
| --- | --- | --- | --- |
| Greenhouse | First name text input | An ordinary text input named `location` stays manual because the documented location picker also supplies coordinate fields. The fixture also simulates the site populating a second approved field during fill and checks that the extension preserves that value and reports partial success. | [Greenhouse Job Board API](https://docs.greenhouse.io/job-board) |
| Lever | Full name text input | A plain input named `compliancePolicyId` remains manual. The same rule covers the documented consent namespace. | [Lever Postings API](https://github.com/Lever/postings-api#apply-to-a-job-posting) |
| Ashby | Office preference single select | A plain input using the reserved `_systemfield_resume` path remains manual because that path denotes an attachment. | [Ashby custom careers page documentation](https://developers.ashbyhq.com/docs/creating-a-custom-careers-page) |
| Workday | Phone input | A neutral text field inside the named Voluntary disclosures section stays manual. Adding an unrelated wizard question preserves the unchanged approval and generates zero writes. | [Workday Career Sites documentation](https://doc.workday.com/workday-education/en-us/course-manuals/recruiting-for-administrators/career-sites.html) |

Run `pnpm build` and `pnpm test:e2e tests/e2e/ats-controls.spec.ts --workers=1`. Playwright serves each file in memory at a recognized URL and at an unrecognized path on the same origin. DNS resolution is disabled and the harness aborts every HTTP(S) request outside its two fixture routes. The harness adds one fixture origin grant to an isolated copy of the package and opens the panel as an extension tab. On the generic path the same adapter test control returns to ordinary review and has no approval.

Across the four fixtures, an explicit fill writes the one current approved value and produces zero clicks, file pickers, or submissions. Prefilled values, unknowns, unapproved proposals, and manual widgets remain untouched. Live hosted markup, permissions, and workflows require authorized tests.
