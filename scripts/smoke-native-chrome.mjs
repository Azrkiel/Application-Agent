// Run with a fresh 1440x900 Xvfb display, Chrome for Testing and xdotool.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const { AA_CHROME, AA_UNPACKED } = process.env;
assert(AA_CHROME && AA_UNPACKED, "Set AA_CHROME and AA_UNPACKED.");
const extension = resolve(AA_UNPACKED);
const manifest = JSON.parse(await readFile(join(extension, "manifest.json")));
assert.equal(manifest.manifest_version, 3);
assert(!manifest.host_permissions?.length);
assert.deepEqual(manifest.permissions, [
  "activeTab",
  "scripting",
  "storage",
  "sidePanel",
]);
const id = createHash("sha256")
  .update(extension)
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (hex) => String.fromCharCode(97 + parseInt(hex, 16)));
const extensionUrl = "chrome-extension://" + id + "/";
const fixture = "http://127.0.0.1:8776/fixtures/ats/greenhouse.html";
assert.equal((await fetch(fixture)).status, 200, "Start the fixture server.");

async function until(read, label) {
  const deadline = Date.now() + 10000;
  let failure;
  do {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      failure = error;
    }
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(label, { cause: failure });
}

async function connect(url) {
  const socket = new WebSocket(url);
  await once(socket, "open");
  let next = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const packet = JSON.parse(data);
    const reply = pending.get(packet.id);
    if (!reply) return;
    pending.delete(packet.id);
    if (packet.error) reply.reject(Error(packet.error.message));
    else reply.resolve(packet.result);
  });
  socket.addEventListener("close", () => {
    for (const reply of pending.values())
      reply.reject(Error("Chrome disconnected"));
  });
  return {
    close: () => socket.close(),
    send(method, params = {}, sessionId) {
      const id = ++next;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
  };
}

const profile = await mkdtemp(join(tmpdir(), "application-agent-native-"));
await mkdir(join(profile, "Default"));
await writeFile(
  join(profile, "Default", "Preferences"),
  JSON.stringify({ extensions: { pinned_extensions: [id] } }),
);
const browser = spawn(
  AA_CHROME,
  [
    "--no-sandbox",
    "--no-first-run",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--no-default-browser-check",
    "--disable-search-engine-choice-screen",
    "--window-position=0,0",
    "--window-size=1440,900",
    "--remote-debugging-port=0",
    "--user-data-dir=" + profile,
    "--disable-extensions-except=" + extension,
    "--load-extension=" + extension,
    fixture,
  ],
  { stdio: "ignore" },
);
const stopped = once(browser, "exit");
let cdp;
try {
  const port = await until(async () => {
    const contents = await readFile(
      join(profile, "DevToolsActivePort"),
      "utf8",
    );
    return contents.split("\n")[0];
  }, "Chrome did not start DevTools.");
  const version = await (
    await fetch("http://127.0.0.1:" + port + "/json/version")
  ).json();
  console.log(version.Browser, "with package", manifest.version);
  cdp = await connect(version.webSocketDebuggerUrl);
  const targets = async () => (await cdp.send("Target.getTargets")).targetInfos;
  const target = (predicate, label) =>
    until(async () => (await targets()).find(predicate), label);
  const worker = (except) =>
    target(
      (entry) =>
        entry.type === "service_worker" &&
        entry.url === extensionUrl + manifest.background.service_worker &&
        entry.targetId !== except,
      "Application Agent service worker did not start.",
    );
  const panelTarget = async () =>
    (await targets()).find(
      ({ url }) => url === extensionUrl + "sidepanel.html",
    );
  const fixtureTarget = (except) =>
    target(
      (entry) =>
        entry.type === "page" &&
        entry.url === fixture &&
        entry.targetId !== except,
      "Synthetic fixture tab did not open.",
    );
  async function attach(info) {
    const { sessionId } = await cdp.send("Target.attachToTarget", {
      targetId: info.targetId,
      flatten: true,
    });
    return async (expression) => {
      const { result, exceptionDetails } = await cdp.send(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: true },
        sessionId,
      );
      if (exceptionDetails)
        throw Error(result.description ?? exceptionDetails.text);
      return result.value;
    };
  }
  function toolbar(position) {
    const x = position === "closed" ? "1237" : "1201";
    execFileSync("xdotool", ["mousemove", x, "63", "click", "1"]);
  }
  const first = await fixtureTarget();
  const page = await attach(first);
  await until(
    () => page("document.querySelector('#approved') !== null"),
    "Fixture missing.",
  );
  const originalWorker = await worker();
  await delay(750);
  const opened = await until(async () => {
    const current = await panelTarget();
    if (current) return current;
    toolbar("closed");
    await delay(500);
    return panelTarget();
  }, "Native side panel did not open.");
  const panel = await attach(opened);
  const wait = (expression, label) => until(() => panel(expression), label);
  const click = (selector) =>
    panel(`document.querySelector(${JSON.stringify(selector)}).click()`);
  async function enter(values) {
    await panel(`(() => {
      for (const [selector, value] of Object.entries(${JSON.stringify(values)})) {
        const input = document.querySelector(selector);
        const setter = Object.getOwnPropertyDescriptor(
          input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
          "value",
        ).set;
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    })()`);
  }
  const tab =
    "(await chrome.tabs.query({ active: true, currentWindow: true }))[0]";
  const active = () => panel(`(async () => ${tab})()`);
  const firstTab = await active();
  assert.equal(firstTab.url, fixture);
  assert.deepEqual(
    await panel(
      "(async () => (await chrome.permissions.getAll()).origins ?? [])()",
    ),
    [],
  );
  assert(
    await panel(
      '(async () => (await chrome.runtime.getContexts({contextTypes:["SIDE_PANEL"]})).length > 0)()',
    ),
  );
  await wait(
    'document.querySelector("input[name=confirmPassphrase]") !== null',
    "Vault setup unavailable.",
  );
  const secret = "synthetic native toolbar fixture passphrase";
  await enter({
    "input[name=passphrase]": secret,
    "input[name=confirmPassphrase]": secret,
  });
  await panel(
    '[...document.querySelectorAll("button")].find(button => button.textContent.trim() === "Create encrypted memory").click()',
  );
  await wait(
    'document.querySelector("#scan") !== null',
    "Vault did not unlock.",
  );
  await panel(
    '[...document.querySelectorAll("summary")].find(summary => summary.textContent.trim() === "Applicant memory").click()',
  );
  await enter({ "#question": "First name", "#answer": "Jordan" });
  await click("#remember");
  await wait(
    'document.querySelector("#scan:not(:disabled)") !== null',
    "Synthetic fact did not save.",
  );
  const approval = '#fields article input[type="checkbox"]';
  const approve = async () => {
    await wait(
      `document.querySelector(${JSON.stringify(approval)})?.checked === false`,
      "Fresh unchecked approval missing.",
    );
    await click(approval);
    await wait(
      'document.querySelector("#fill:not(:disabled)") !== null',
      "Fill action did not enable.",
    );
  };
  await click("#scan");
  await wait(
    'document.querySelector("#fields article") !== null',
    "Initial scan did not return fields.",
  );
  await enter({ "#question": "Middle name", "#answer": "Application-scoped" });
  await panel(
    'document.querySelector("#remember").form.elements.namedItem("scope").value = "application"',
  );
  await click("#remember");
  const middleStatus =
    '[...document.querySelectorAll("#fields article")].find(row => row.querySelector("strong")?.textContent === "Middle name")?.querySelector("small")?.textContent';
  await wait(
    `(${middleStatus})?.startsWith("verified")`,
    "Application-scoped fact did not resolve in its own application.",
  );
  await approve();

  const closed = await cdp.send("Target.closeTarget", {
    targetId: originalWorker.targetId,
  });
  assert(closed.success, "Chrome did not stop the extension worker.");
  await until(
    async () =>
      !(await targets()).some(
        ({ targetId }) => targetId === originalWorker.targetId,
      ),
    "Original worker stayed active.",
  );
  toolbar("open");
  await worker(originalWorker.targetId);
  assert.equal((await active()).id, firstTab.id);
  assert.equal(await page('document.querySelector("#approved").value'), "");
  console.log(
    "Native toolbar opened SIDE_PANEL with only activeTab. Stopped and woke a new MV3 worker.",
  );

  const oldDocument = await page("performance.timeOrigin");
  await page('history.pushState(null, "", "?application=other")');
  await wait(
    `(${middleStatus})?.startsWith("unknown") && document.querySelector("#fill:disabled") !== null`,
    "SPA application inherited the scoped answer or approval.",
  );
  assert.equal(await page("performance.timeOrigin"), oldDocument);
  await page('history.replaceState(null, "", location.pathname)');
  await wait(
    `(${middleStatus})?.startsWith("verified") && document.querySelector("#fill:disabled") !== null`,
    "Returning to the application reused an approval.",
  );
  await approve();
  await cdp.send("Target.activateTarget", { targetId: first.targetId });
  execFileSync("xdotool", ["key", "Control_L+r"]);
  await until(
    async () => (await page("performance.timeOrigin")) !== oldDocument,
    "Same-URL reload did not replace the document.",
  );
  const invalidated =
    'document.querySelector("#fill:disabled") !== null && !document.querySelector("#fields input[type=checkbox]")';
  await wait(invalidated, "Same-URL reload retained approval.");
  await click("#scan");
  await approve();

  execFileSync("xdotool", ["key", "Control_L+t"]);
  execFileSync("xdotool", ["type", fixture]);
  execFileSync("xdotool", ["key", "Return"]);
  const other = await fixtureTarget(first.targetId);
  const second = await attach(other);
  await until(
    () => second('document.querySelector("#approved") !== null'),
    "Second tab did not load.",
  );
  await second(
    'document.querySelector("#unapproved").value = "Second-tab-only"',
  );
  await wait(invalidated, "Second same-URL tab inherited approval.");
  const secondTab = await active();
  assert.notEqual(secondTab.id, firstTab.id);
  assert.equal(
    secondTab.url,
    undefined,
    "Second tab had a grant before its toolbar click.",
  );
  await click("#scan");
  await wait(
    'document.querySelector("#status")?.textContent.includes("toolbar icon")',
    "The ungranted tab did not request toolbar activation.",
  );
  toolbar("open");
  await until(
    async () => (await active()).url === fixture,
    "Toolbar did not grant the second tab.",
  );
  await click("#scan");
  await approve();
  await click("#fill");
  await wait(
    'document.querySelector("#status")?.textContent.includes("Filled 1 approved fields")',
    "Exact second-tab fill failed.",
  );
  assert.equal(
    await second('document.querySelector("#approved").value'),
    "Jordan",
  );
  assert.equal(
    await second('document.querySelector("#unapproved").value'),
    "Second-tab-only",
  );
  assert.equal(await page('document.querySelector("#approved").value'), "");
  assert.deepEqual(
    await panel(
      "(async () => (await chrome.permissions.getAll()).origins ?? [])()",
    ),
    [],
  );
  console.log(
    "SPA navigation, same-URL reload and the second tab required fresh approval. Only the second tab was filled.",
  );
} finally {
  cdp?.close();
  browser.kill("SIGTERM");
  await stopped;
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
