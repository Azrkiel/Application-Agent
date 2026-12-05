import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { resolve as resolveField } from "../../apps/extension/src/core";
import type {} from "../../apps/extension/src/page-client";

const builtBridge = resolve("apps/extension/.output/chrome-mv3/page.js");

async function openFixture(page: Page, html: string) {
  // The synthetic page exercises the packaged browser code. The existing
  // extension smoke test separately covers isolated injection and approval.
  await page.goto("http://127.0.0.1:8765/demo-application.html");
  await page.setContent(html);
  await page.addScriptTag({ path: builtBridge });
  const scan = await page.evaluate(() =>
    globalThis.applicationAgentStarter?.scan(),
  );
  if (!scan) throw Error("The packaged browser bridge did not load.");
  return scan;
}

function fill(page: Page, scanId: string, fieldId: string, value: string) {
  return page.evaluate(
    ({ scanId, fieldId, value }) =>
      globalThis.applicationAgentStarter?.fill(scanId, fieldId, value),
    { scanId, fieldId, value },
  );
}

test("matches a generic contact field only when its label and autocomplete agree", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `<form>
      <label>Contact e-mail (personal)<input id="email" type="email" autocomplete="email"></label>
      <label>Applicant mobile number<input id="phone" type="tel" autocomplete="tel"></label>
      <label>Your surname<input id="surname" autocomplete="family-name"></label>
      <label>Reference email<input id="reference" type="email" autocomplete="email"></label>
      <fieldset><legend>Professional references</legend>
        <label>Applicant contact email<input id="reference-contact" type="email" autocomplete="email"></label>
      </fieldset>
      <label>Email for notifications<input id="notifications" type="email" autocomplete="email"></label>
      <label>Contact e-mail<input id="mismatch" autocomplete="tel"></label>
      <label>Contact email<input id="work" type="email" autocomplete="work email"></label>
      <label>Contact email address<input id="missing" type="email"></label>
      <label>Work authorization email<input id="protected" type="email" autocomplete="email"></label>
      <input id="unlabeled" type="email" autocomplete="email">
    </form>`,
  );
  const facts = [
    {
      id: "email",
      question: "Email",
      answer: "applicant@example.test",
      scope: "global",
      confirmed: true as const,
    },
    {
      id: "phone",
      question: "Phone",
      answer: "202-555-0100",
      scope: "global",
      confirmed: true as const,
    },
    {
      id: "surname",
      question: "Last name",
      answer: "Example",
      scope: "global",
      confirmed: true as const,
    },
  ];
  const proposal = (label: string, evidence = facts) => {
    const field = scan.fields.find((field) => field.label === label);
    if (!field) throw Error("Missing fixture field " + label);
    return resolveField(field, evidence, "application");
  };
  const email = proposal("Contact e-mail (personal)");
  expect(email).toMatchObject({
    status: "verified",
    value: "applicant@example.test",
    evidence: ["email"],
  });
  expect(proposal("Applicant mobile number")).toMatchObject({
    status: "verified",
    value: "202-555-0100",
    evidence: ["phone"],
  });
  expect(proposal("Your surname")).toMatchObject({
    status: "verified",
    value: "Example",
    evidence: ["surname"],
  });
  for (const label of [
    "Reference email",
    "Applicant contact email",
    "Email for notifications",
    "Contact e-mail",
    "Contact email",
    "Contact email address",
  ]) {
    expect(proposal(label)).toMatchObject({ status: "unknown" });
  }
  for (const label of ["Work authorization email", "Unlabeled field"]) {
    expect(proposal(label)).toMatchObject({ status: "manual" });
  }
  const conflicting = {
    ...facts[0],
    id: "different-email",
    question: "Contact e-mail (personal)",
    answer: "another@example.test",
  };
  expect(
    proposal("Contact e-mail (personal)", [...facts, conflicting]),
  ).toMatchObject({ status: "unknown", blockedByConflict: true });
  await expect(page.locator("#email")).toBeEmpty();
  await page.locator("#email").evaluate((input) => {
    input.setAttribute("autocomplete", "off");
  });
  expect(await fill(page, scan.scanId, email.id, email.value)).toMatchObject({
    ok: false,
  });
  await expect(page.locator("#email")).toBeEmpty();
});

test("fills an actual React controlled input and updates the component state", async ({
  page,
}) => {
  await openFixture(page, '<form id="root"></form>');
  const fromExtension = createRequire(resolve("apps/extension/package.json"));
  const react = fromExtension.resolve("react");
  const reactDom = fromExtension.resolve("react-dom");
  const scheduler = createRequire(reactDom).resolve("scheduler");
  const modules = {
    react: join(dirname(react), "cjs/react.production.js"),
    "react-dom": join(dirname(reactDom), "cjs/react-dom.production.js"),
    "react-dom/client": join(
      dirname(reactDom),
      "cjs/react-dom-client.production.js",
    ),
    scheduler: join(dirname(scheduler), "cjs/scheduler.production.js"),
  };
  const wrappers = await Promise.all(
    Object.entries(modules).map(async ([name, path]) => {
      const source = await readFile(path, "utf8");
      return `${JSON.stringify(name)}: (require, module, exports) => {\n${source}\n}`;
    }),
  );
  await page.addScriptTag({
    content: `(() => {
      const sources = { ${wrappers.join(",")} };
      const loaded = new Map();
      const require = (name) => {
        if (loaded.has(name)) return loaded.get(name).exports;
        const module = { exports: {} };
        loaded.set(name, module);
        sources[name](require, module, module.exports);
        return module.exports;
      };
      const { createElement, useState } = require("react");
      function Fixture() {
        const [value, setValue] = useState("");
        return [
          createElement("label", { key: "label" }, "Controlled name",
            createElement("input", { value, onChange: (event) => setValue(event.target.value) })
          ),
          createElement("output", { key: "state" }, value),
        ];
      }
      require("react-dom/client").createRoot(document.getElementById("root"))
        .render(createElement(Fixture));
    })();`,
  });
  await expect(page.getByLabel("Controlled name")).toBeEmpty();
  const scan = await page.evaluate(() =>
    globalThis.applicationAgentStarter?.scan(),
  );
  if (!scan) throw Error("Missing scan.");
  expect(
    await fill(page, scan.scanId, scan.fields[0].id, "Jordan"),
  ).toMatchObject({
    ok: true,
  });
  await expect(page.getByLabel("Controlled name")).toHaveValue("Jordan");
  await expect(page.locator("output")).toHaveText("Jordan");
});

test("scans standard choices and exposes ambiguous widgets as manual", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `
    <form>
      <label for="team">Team preference</label>
      <select id="team">
        <option value="">Choose</option>
        <option value="design">Design</option>
        <optgroup label="Unavailable" disabled><option value="ops">Operations</option></optgroup>
      </select>
      <fieldset>
        <legend>Office preference</legend>
        <label><input type="radio" name="office" value="north">North</label>
        <label><input type="radio" name="office" value="south">South</label>
      </fieldset>
      <fieldset>
        <legend>Optional tour</legend>
        <label><input type="checkbox" name="tour" value="join">Join tour</label>
      </fieldset>
      <fieldset>
        <legend>Topics</legend>
        <label><input type="checkbox" name="topics" value="art">Art</label>
        <label><input type="checkbox" name="topics" value="math">Math</label>
      </fieldset>
      <fieldset>
        <legend>Terms of service</legend>
        <label><input type="checkbox" name="terms" value="agree">I agree</label>
      </fieldset>
      <div role="combobox" aria-label="Office widget" tabindex="0">Choose</div>
      <div contenteditable aria-label="Rich notes">Existing notes</div>
      <label>Are you legally authorized to work in the United States?<input id="eligibility"></label>
      <label hidden>Hidden trap<input></label>
      <label style="opacity:0">Transparent trap<input></label>
      <fieldset disabled><label>Disabled field<input></label></fieldset>
      <button type="submit">Submit</button>
    </form>`,
  );
  const field = (label: string) => {
    const result = scan.fields.find((item) => item.label === label);
    if (!result) throw Error("Missing fixture field " + label);
    return result;
  };
  expect(scan.fields.map((entry) => entry.label)).not.toEqual(
    expect.arrayContaining([
      "Hidden trap",
      "Transparent trap",
      "Disabled field",
    ]),
  );
  expect(scan.fields).toHaveLength(8);
  const expected = [
    ["Team preference", "design"],
    ["Office preference", "south"],
    ["Optional tour", "join"],
  ];
  for (const [label, value] of expected) {
    const row = field(label);
    expect(row.sensitive).toBe(false);
    expect(row.options.some((option) => option.value === value)).toBe(true);
    expect(await fill(page, scan.scanId, row.id, value)).toMatchObject({
      ok: true,
    });
  }
  expect(field("Team preference").options).toEqual([
    { label: "Design", value: "design" },
  ]);
  await expect(page.locator("#team")).toHaveValue("design");
  await expect(page.getByLabel("South")).toBeChecked();
  await expect(page.getByLabel("Join tour")).toBeChecked();
  for (const label of [
    "Topics",
    "Terms of service",
    "Office widget",
    "Rich notes",
    "Are you legally authorized to work in the United States?",
  ]) {
    const row = field(label);
    expect(row).toMatchObject({ sensitive: true });
    expect(await fill(page, scan.scanId, row.id, "fixture")).toMatchObject({
      ok: false,
    });
  }
  expect(field("Topics").options).toEqual([
    { label: "Art", value: "art" },
    { label: "Math", value: "math" },
  ]);
  expect(field("Terms of service").options).toEqual([]);
});

test("describes accessible manual controls and excludes visible trap markers", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `<form>
      <span id="first">Office</span><span id="second">choice</span>
      <input role="combobox" aria-labelledby="first second" aria-label="Wrong name"
        aria-required="true" aria-controls="choices" value="South">
      <div id="choices" role="listbox">
        <div role="option">South</div><div role="option" aria-disabled="true">North</div>
      </div>
      <div contenteditable aria-label="Notes">Applicant notes</div>
      <div role="radiogroup" aria-label="Schedule">
        <label><input type="radio" name="schedule" value="am" required>Morning</label>
        <label><input type="radio" name="schedule" value="pm">Afternoon</label>
      </div>
      <fieldset><legend>Legal attestation</legend><label>Name<input></label></fieldset>
      <input placeholder="Ambiguous prompt">
      <label>Leave this field blank<input></label>
      <label>Updated website<input name="candidate_honeypot"></label>
      <label data-honeypot>Contact<input></label>
      <label style="content-visibility:hidden">Clipped field<input></label>
    </form>`,
  );
  expect(scan.fields).toEqual([
    expect.objectContaining({
      label: "Office choice",
      sensitive: true,
      required: true,
      existingValuePresent: true,
      options: [{ label: "South", value: "South" }],
    }),
    expect.objectContaining({
      label: "Notes",
      type: "contenteditable",
      sensitive: true,
      existingValuePresent: true,
    }),
    expect.objectContaining({
      label: "Schedule",
      type: "radio",
      required: true,
      sensitive: false,
    }),
    expect.objectContaining({ label: "Name", sensitive: true }),
    expect.objectContaining({ label: "Unlabeled field", sensitive: true }),
  ]);
  expect(await fill(page, scan.scanId, scan.fields[2].id, "pm")).toMatchObject({
    ok: true,
  });
  await expect(page.getByText("Afternoon").locator("input")).toBeChecked();
});

test("rejects moved, replaced, constrained, and prefilled controls", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `
    <form id="first">
      <label for="moved">Moved</label><input id="moved">
      <label for="replaced">Replaced</label><input id="replaced">
      <label for="changed">Changed</label><input id="changed" pattern="[A-Z]+">
      <label for="prefilled">Prefilled</label><input id="prefilled" value="Existing">
      <label for="late">Late answer</label><input id="late">
    </form>
    <form id="second"></form>`,
  );
  await page.evaluate(() => {
    const element = (id: string) =>
      document.getElementById(id) as HTMLInputElement;
    element("second").append(element("moved"));
    element("replaced").replaceWith(element("replaced").cloneNode());
    element("changed").pattern = "[a-z]+";
    element("late").value = "Typed since scan";
  });
  for (const field of scan.fields) {
    expect(await fill(page, scan.scanId, field.id, "NEW")).toMatchObject({
      ok: false,
    });
  }
  await expect(page.locator("#moved")).toBeEmpty();
  await expect(page.locator("#replaced")).toBeEmpty();
  await expect(page.locator("#changed")).toBeEmpty();
  await expect(page.locator("#prefilled")).toHaveValue("Existing");
  await expect(page.locator("#late")).toHaveValue("Typed since scan");
});

test("rejects a replaced form container even when the original field stays at the same path", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `
    <form><label for="name">Name</label><input id="name"></form>`,
  );
  await page.evaluate(() => {
    const form = document.querySelector("form");
    if (!form) throw Error("Missing fixture form.");
    const replacement = document.createElement("form");
    replacement.append(...form.childNodes);
    form.replaceWith(replacement);
  });
  expect(
    await fill(page, scan.scanId, scan.fields[0].id, "Synthetic"),
  ).toMatchObject({ ok: false });
  await expect(page.locator("#name")).toBeEmpty();
});

test("uses the native setter, validates without invalid or submit events, and checks readback", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `
    <form>
      <label for="code">Office code</label>
      <input id="code" required minlength="3" maxlength="5" pattern="[A-Z]+">
      <label for="volatile">Volatile field</label>
      <input id="volatile">
      <label for="hours">Hours</label>
      <input id="hours" type="number" min="2" max="10" step="2">
    </form>`,
  );
  await page.evaluate(() => {
    const form = document.querySelector("form");
    const code = document.querySelector<HTMLInputElement>("#code");
    const volatile = document.querySelector<HTMLInputElement>("#volatile");
    if (!form || !code || !volatile) throw Error("Missing fixture controls.");
    const native = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    );
    Object.defineProperty(code, "value", {
      get: native?.get,
      set: () => {
        throw Error("The instance setter must not be invoked.");
      },
    });
    const events: string[] = [];
    for (const name of ["input", "change", "blur", "invalid", "submit"]) {
      form.addEventListener(
        name,
        () => {
          events.push(name);
          form.dataset.events = events.join(" ");
        },
        true,
      );
    }
    volatile.addEventListener("input", () => {
      volatile.value = "Changed by page";
    });
  });
  const [code, volatile, hours] = scan.fields;
  expect(code).toMatchObject({
    required: true,
    minLength: 3,
    maxLength: 5,
    constraints: { pattern: "[A-Z]+" },
  });
  expect(hours.constraints).toEqual({ min: "2", max: "10", step: "2" });
  expect(await fill(page, scan.scanId, code.id, "AB")).toMatchObject({
    ok: false,
  });
  expect(await fill(page, scan.scanId, code.id, "bad")).toMatchObject({
    ok: false,
  });
  await expect(page.locator("#code")).toBeEmpty();
  expect(await fill(page, scan.scanId, code.id, "ABC")).toMatchObject({
    ok: true,
  });
  await expect(page.locator("#code")).toHaveValue("ABC");
  await expect(page.locator("form")).toHaveAttribute(
    "data-events",
    "input change blur",
  );
  expect(await fill(page, scan.scanId, volatile.id, "Approved")).toMatchObject({
    ok: false,
  });
  await expect(page.locator("#volatile")).toHaveValue("Changed by page");
  await expect(page.locator("form")).toHaveAttribute(
    "data-events",
    "input change blur input",
  );
});

test("retires changed options and detects constraint changes during event delivery", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `<form>
      <label>Office<select id="office">
        <option value="">Choose</option><option value="south">South</option>
      </select></label>
      <label>Site-controlled answer<input id="controlled"></label>
      <label>Independent answer<input id="independent"></label>
      <button>Submit</button>
    </form>`,
  );
  await page.evaluate(() => {
    const option = document.querySelector<HTMLOptionElement>('[value="south"]');
    const controlled = document.querySelector<HTMLInputElement>("#controlled");
    const form = document.querySelector("form");
    if (!option || !controlled || !form) throw Error("Missing fixture.");
    option.disabled = true;
    option.disabled = false;
    controlled.addEventListener("input", () => {
      // Matches the approved value but changes the original field contract.
      controlled.pattern = "[A-Z]+";
    });
    const events: string[] = [];
    for (const name of [
      "input",
      "change",
      "blur",
      "invalid",
      "click",
      "submit",
    ]) {
      form.addEventListener(
        name,
        (event) => {
          events.push(name + ":" + (event.target as Element).id);
          form.dataset.events = events.join(" ");
        },
        true,
      );
    }
  });
  const [office, controlled, independent] = scan.fields;
  expect(await fill(page, scan.scanId, office.id, "south")).toMatchObject({
    ok: false,
  });
  expect(await fill(page, scan.scanId, controlled.id, "EXACT")).toMatchObject({
    ok: false,
  });
  expect(await fill(page, scan.scanId, independent.id, "Exact")).toMatchObject({
    ok: true,
  });
  await expect(page.locator("#office")).toHaveValue("");
  await expect(page.locator("#controlled")).toHaveValue("EXACT");
  await expect(page.locator("#independent")).toHaveValue("Exact");
  await expect(page.locator("form")).toHaveAttribute(
    "data-events",
    "input:controlled input:independent change:independent blur:independent",
  );
});

test("keeps open shadow controls bound to their own host and label scope", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `
    <span id="shared-label">Incorrect document-level label</span>
    <div id="left"></div>
    <div id="right"></div>
    <div id="to-move"></div>
    <div id="move-destination"></div>
    <div id="to-replace"></div>
    <div id="can-hide"><div id="hidden-later"></div></div>
    <div aria-hidden="true"><div id="hidden"></div></div>
    <div id="closed"></div>
    <script>
      const shadowField = (id, label, mode = "open") => {
        const root = document.getElementById(id).attachShadow({ mode });
        root.innerHTML = '<span id="shared-label">' + label + '</span>' +
          '<input aria-labelledby="shared-label">';
      };
      shadowField("left", "Office code");
      shadowField("right", "Office code");
      shadowField("to-move", "Moved shadow field");
      shadowField("to-replace", "Replaced shadow field");
      shadowField("hidden-later", "Hidden after scan");
      shadowField("hidden", "Hidden shadow field");
      shadowField("closed", "Closed shadow field", "closed");
    </script>`,
  );
  expect(scan.fields.map(({ label }) => label)).toEqual([
    "Office code",
    "Office code",
    "Moved shadow field",
    "Replaced shadow field",
    "Hidden after scan",
  ]);
  const [left, right, moved, replaced, hidden] = scan.fields;
  expect(left.id).not.toBe(right.id);
  expect(await fill(page, scan.scanId, right.id, "RIGHT")).toMatchObject({
    ok: true,
  });
  await expect(page.locator("#left").locator("input")).toBeEmpty();
  await expect(page.locator("#right").locator("input")).toHaveValue("RIGHT");
  expect(await fill(page, scan.scanId, left.id, "LEFT")).toMatchObject({
    ok: true,
  });
  await expect(page.locator("#left").locator("input")).toHaveValue("LEFT");

  await page.evaluate(() => {
    const move = document.getElementById("to-move");
    const replace = document.getElementById("to-replace");
    const destination = document.getElementById("move-destination");
    const hide = document.getElementById("can-hide");
    if (!move || !replace?.shadowRoot || !destination || !hide)
      throw Error("Missing shadow fixture host.");
    destination.append(move);
    hide.setAttribute("aria-hidden", "true");
    const originalInput = replace.shadowRoot.querySelector("input");
    if (!originalInput) throw Error("Missing shadow fixture control.");
    const clone = replace.cloneNode(true) as HTMLElement;
    const newRoot = clone.attachShadow({ mode: "open" });
    newRoot.innerHTML = replace.shadowRoot.innerHTML;
    newRoot.querySelector("input")?.replaceWith(originalInput);
    replace.replaceWith(clone);
  });
  for (const field of [moved, replaced, hidden]) {
    expect(await fill(page, scan.scanId, field.id, "STALE")).toMatchObject({
      ok: false,
    });
  }
  await expect(page.locator("#to-move").locator("input")).toBeEmpty();
  await expect(page.locator("#to-replace").locator("input")).toBeEmpty();
  await expect(page.locator("#hidden-later").locator("input")).toBeEmpty();
});

test("incremental scans retain only unchanged field IDs", async ({ page }) => {
  const initial = await openFixture(
    page,
    `<form>
      <label>Stable question <input id="stable"></label>
      <label>Changed question <input id="changed"></label>
      <label>Removed question <input id="removed"></label>
      <label>Reinserted question <input id="reinserted"></label>
    </form>`,
  );
  const [stable, changed, removed, reinserted] = initial.fields;
  const dirty = (scanId: string) =>
    page.evaluate(
      (id) => globalThis.applicationAgentStarter?.isDirty(id),
      scanId,
    );
  expect(await dirty(initial.scanId)).toBe(false);
  await page.evaluate(() => {
    document.querySelector("#changed")?.setAttribute("maxlength", "16");
    document.querySelector("#removed")?.remove();
    const form = document.querySelector("form");
    const label = document.querySelector("#reinserted")?.parentElement;
    if (!form || !label) throw Error("Missing fixture field.");
    label.remove();
    form.append(label);
    form.insertAdjacentHTML(
      "beforeend",
      '<label>New question <input id="new"></label>',
    );
  });
  expect(await dirty(initial.scanId)).toBe(true);
  const refreshed = await page.evaluate(() =>
    globalThis.applicationAgentStarter?.scan(),
  );
  if (!refreshed) throw Error("Missing rescan.");
  const byLabel = new Map(
    refreshed.fields.map((field) => [field.label, field.id]),
  );
  expect(refreshed.scanId).not.toBe(initial.scanId);
  expect(await dirty(initial.scanId)).toBe(true);
  expect(await dirty(refreshed.scanId)).toBe(false);
  expect(byLabel.get(stable.label)).toBe(stable.id);
  expect(byLabel.get(changed.label)).not.toBe(changed.id);
  expect(byLabel.has(removed.label)).toBe(false);
  expect(byLabel.get(reinserted.label)).not.toBe(reinserted.id);
  expect(byLabel.get("New question")).toBeTruthy();
  expect(await fill(page, initial.scanId, stable.id, "STALE")).toMatchObject({
    ok: false,
  });
  for (const field of [changed, removed, reinserted]) {
    expect(await fill(page, refreshed.scanId, field.id, "STALE")).toMatchObject(
      { ok: false },
    );
  }
  expect(
    await fill(page, refreshed.scanId, stable.id, "APPROVED"),
  ).toMatchObject({ ok: true });
  await expect(page.locator("#stable")).toHaveValue("APPROVED");
  await expect(page.locator("#changed")).toBeEmpty();
  await expect(page.locator("#new")).toBeEmpty();
});

test("an intervening edit retires the exact field even when its value is cleared", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    "<label>Email<input type=email></label><label>Name<input></label>",
  );
  const [email, name] = scan.fields;
  await page.evaluate(() => {
    const input = document.querySelector("input");
    if (!input) throw Error("Missing fixture input.");
    input.value = "typed@example.test";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(
    await fill(page, scan.scanId, email.id, "stale@example.test"),
  ).toMatchObject({ ok: false });
  const refreshed = await page.evaluate(() =>
    globalThis.applicationAgentStarter?.scan(),
  );
  expect(refreshed?.fields[0].id).not.toBe(email.id);
  expect(refreshed?.fields[1].id).toBe(name.id);
  await expect(page.getByLabel("Email")).toBeEmpty();
});

test("nested aria-labelledby names cannot hide protected fields", async ({
  page,
}) => {
  const scan = await openFixture(
    page,
    `
    <span id="document-name">Pass<strong>port</strong><select id="fixture-document" aria-labelledby="document-name">
      <option value="">Choose</option><option value="fixture">Fixture</option>
    </select></span>
    <label>Work<strong> authorization</strong><select id="fixture-work">
      <option value="">Choose</option><option value="fixture">Fixture</option>
    </select></label>
  `,
  );
  expect(scan.fields).toEqual([
    expect.objectContaining({ label: "Passport", sensitive: true }),
    expect.objectContaining({ label: "Work authorization", sensitive: true }),
  ]);
  for (const field of scan.fields) {
    expect(await fill(page, scan.scanId, field.id, "fixture")).toMatchObject({
      ok: false,
    });
  }
  await expect(page.locator("#fixture-document")).toHaveValue("");
  await expect(page.locator("#fixture-work")).toHaveValue("");
});
