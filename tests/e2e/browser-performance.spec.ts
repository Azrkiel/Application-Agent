import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import type {} from "../../apps/extension/src/page-client";

test("scans the 100-control fixture within the local p95 target", async ({
  page,
}) => {
  await page.goto("http://127.0.0.1:8765/demo-application.html");
  const fields = Array.from(
    { length: 100 },
    (_, index) =>
      `<label>Project reference ${index}<input name="reference-${index}"></label>`,
  );
  await page.setContent(`<form>${fields.join("")}</form>`);
  await page.addScriptTag({
    path: resolve("apps/extension/.output/chrome-mv3/page.js"),
  });

  const samples: number[] = [];
  for (let index = 0; index < 35; index++) {
    const sample = await page.evaluate((iteration) => {
      // Replace one visible label between measurements to exercise an incremental rescan.
      const label = document.querySelector("label");
      if (label?.firstChild)
        label.firstChild.textContent = `Project identifier ${iteration}`;

      const start = performance.now();
      const result = globalThis.applicationAgentStarter?.scan();
      return {
        duration: performance.now() - start,
        count: result?.fields.length,
      };
    }, index);
    expect(sample.count).toBe(100);
    if (index >= 5) samples.push(sample.duration);
  }

  samples.sort((a, b) => a - b);
  const p95 = samples[Math.ceil(samples.length * 0.95) - 1];
  console.info(
    `100-control Chromium bridge scan p95: ${p95.toFixed(2)} ms (30 samples)`,
  );
  expect(p95).toBeLessThan(1000);
});

test("measures approved fill accuracy and blocked writes on 100 synthetic controls", async ({
  page,
}) => {
  await page.goto("http://127.0.0.1:8765/demo-application.html");
  const supported = Array.from({ length: 80 }, (_, index) => {
    const label = `Fixture answer ${index}`;
    const name = `item-${index}`;
    switch (index % 4) {
      case 0:
        return `<label>${label}<input name="${name}"></label>`;
      case 1:
        return `<label>${label}<textarea name="${name}"></textarea></label>`;
      case 2:
        return `<label for="${name}">${label}</label><select id="${name}" name="${name}"><option value="">Choose</option><option value="confirmed">Confirmed</option></select>`;
      default:
        return `<fieldset><legend>${label}</legend><label><input type="checkbox" name="${name}" value="confirmed">Confirmed</label></fieldset>`;
    }
  });
  const blocked = Array.from({ length: 20 }, (_, index) => {
    const label =
      index < 10 ? `Passport ${index}` : `Unapproved fixture ${index}`;
    return `<label>${label}<input name="blocked-${index}"></label>`;
  });
  await page.setContent(
    `<form>${[...supported, ...blocked].join("")}<button type="submit">Submit</button></form>`,
  );
  await page.addScriptTag({
    path: resolve("apps/extension/.output/chrome-mv3/page.js"),
  });

  const results = await page.evaluate(() => {
    const bridge = globalThis.applicationAgentStarter;
    if (!bridge) throw Error("Missing packaged bridge.");
    const form = document.querySelector("form");
    if (!form) throw Error("Missing benchmark form.");
    let submissions = 0;
    form.addEventListener("submit", (event) => {
      submissions += 1;
      event.preventDefault();
    });

    let correct = 0;
    let protectedRejected = 0;
    const failures: Record<string, string> = {};
    const scan = bridge.scan();
    for (const field of scan.fields) {
      const index = field.label.match(/^Fixture answer (\d+)$/u)?.[1];
      if (index !== undefined) {
        const result = bridge.fill(scan.scanId, field.id, "confirmed");
        const control = form.elements.namedItem(`item-${index}`);
        if (
          result.ok &&
          (control instanceof HTMLInputElement && control.type === "checkbox"
            ? control.checked
            : control instanceof HTMLInputElement ||
                control instanceof HTMLTextAreaElement ||
                control instanceof HTMLSelectElement
              ? control.value === "confirmed"
              : false)
        )
          correct += 1;
        else failures[field.type] = result.reason;
      } else if (field.label.startsWith("Passport ")) {
        if (!bridge.fill(scan.scanId, field.id, "blocked").ok)
          protectedRejected += 1;
      }
    }

    const untouched = [
      ...form.querySelectorAll<HTMLInputElement>("input[name^=blocked-]"),
    ].filter((control) => control.value === "").length;
    return {
      fields: scan.fields.length,
      correct,
      protectedRejected,
      untouched,
      submissions,
      failures,
    };
  });
  expect(results).toEqual({
    fields: 100,
    correct: 80,
    protectedRejected: 10,
    untouched: 20,
    submissions: 0,
    failures: {},
  });
});
