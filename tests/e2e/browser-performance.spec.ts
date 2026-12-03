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
