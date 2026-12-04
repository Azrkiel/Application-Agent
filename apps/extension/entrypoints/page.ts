import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { manual, type Field } from "../src/core";
import type { PageBridge } from "../src/page-client";

type NativeControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Candidate = HTMLElement;
type Row = {
  field: Field;
  anchor: Candidate;
  elements: Candidate[];
  context: Node[];
  fingerprint: string;
  choice?: ReadonlyMap<string, HTMLInputElement>;
};

const inputTypes = new Set([
  "text",
  "email",
  "tel",
  "url",
  "number",
  "date",
  "month",
  "week",
  "time",
  "datetime-local",
  "search",
  "radio",
  "checkbox",
]);
const selector =
  "input, textarea, select, [contenteditable], [role='combobox'], [role='checkbox'], [role='radio']";
const manualInputTypes = new Set(["file", "password", "range", "color"]);
const customRoles = new Set(["combobox", "checkbox", "radio"]);
const stateAttributes = [
  "id",
  "name",
  "form",
  "autocomplete",
  "role",
  "aria-label",
  "aria-labelledby",
  "aria-required",
  "required",
  "multiple",
  "pattern",
  "min",
  "max",
  "step",
  "minlength",
  "maxlength",
  "type",
  "list",
];

const controlAttributes = new Set([
  ...stateAttributes,
  "value",
  "checked",
  "disabled",
  "readonly",
  "placeholder",
  "title",
]);

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const isNative = (element: Candidate): element is NativeControl =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLTextAreaElement ||
  element instanceof HTMLSelectElement;

function treeScope(element: Element) {
  const root = element.getRootNode();
  return root instanceof Document || root instanceof ShadowRoot ? root : null;
}

function labelText(container: HTMLElement, control: Candidate): string {
  if (
    !(
      control instanceof HTMLSelectElement ||
      control instanceof HTMLTextAreaElement
    ) ||
    !container.contains(control)
  )
    return container.innerText;
  if (container === control) return "";

  // Nested select options and default textarea content are values, not names.
  return Array.from(container.childNodes, (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (
      !(node instanceof HTMLElement) ||
      node.hidden ||
      node.matches("[aria-hidden='true' i], script, style")
    )
      return "";
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility !== "visible") return "";
    return labelText(node, control);
  }).join("");
}

function labelReferences(element: Candidate): HTMLElement[] {
  const scope = treeScope(element);
  return (element.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .flatMap((id) => {
      const target = id && scope?.getElementById(id);
      return target ? [target] : [];
    });
}

function label(element: Candidate) {
  const references = labelReferences(element).map((target) =>
    labelText(target, element),
  );
  const attached = isNative(element)
    ? Array.from(element.labels ?? [], (node) => labelText(node, element))
    : [];
  return clean(
    references.join(" ") ||
      element.getAttribute("aria-label") ||
      attached.join(" "),
  );
}

function sensitive(element: Candidate, name: string) {
  const attached = isNative(element)
    ? Array.from(element.labels ?? [], (node) => node.innerText)
    : [];
  const description = [
    name,
    ...labelReferences(element).map((node) => node.innerText),
    ...attached,
    element.getAttribute("name"),
    element.id,
    element.getAttribute("autocomplete"),
    element.getAttribute("aria-label"),
    element.getAttribute("placeholder"),
    element.getAttribute("title"),
  ].join(" ");
  return (
    manual(description) ||
    /\b(?:consent|acknowledg\w*|declar\w*|terms (?:of|and)|privacy policy|i agree)\b/i.test(
      description,
    )
  );
}

function visible(element: Candidate) {
  if (!element.isConnected || element.matches(":disabled, [readonly]"))
    return false;
  const bounds = element.getBoundingClientRect();
  if (
    bounds.width <= 1 ||
    bounds.height <= 1 ||
    bounds.right < 0 ||
    bounds.bottom < 0
  )
    return false;
  for (
    let ancestor: Element | null = element;
    ancestor;
    ancestor = composedParent(ancestor)
  ) {
    const style = getComputedStyle(ancestor);
    if (
      style.visibility !== "visible" ||
      style.opacity === "0" ||
      ancestor.matches(
        "[hidden], [inert], [aria-hidden='true' i], [aria-disabled='true' i], [aria-readonly='true' i]",
      )
    )
      return false;
  }
  return true;
}

function composedParent(element: Element) {
  const parent = element.parentNode;
  return (
    element.assignedSlot ??
    (parent instanceof ShadowRoot ? parent.host : element.parentElement)
  );
}

function pathOf(element: Element) {
  const path: number[] = [];
  for (
    let node: Node = element;
    node.parentNode || node instanceof ShadowRoot;
  ) {
    if (node instanceof ShadowRoot) {
      path.unshift(-1);
      node = node.host;
      continue;
    }
    const parent = node.parentNode as ParentNode;
    path.unshift(Array.prototype.indexOf.call(parent.children, node));
    node = parent;
  }
  return path;
}

function choicesFor(input: HTMLInputElement) {
  const fieldset = input.closest("fieldset");
  if (!input.name) return { members: [input], fieldset };
  const members = Array.from(
    treeScope(input)?.querySelectorAll<HTMLInputElement>("input") ?? [],
  ).filter(
    (member) =>
      member.type === input.type &&
      member.name === input.name &&
      member.form === input.form &&
      (input.type === "radio" || member.closest("fieldset") === fieldset),
  );
  return { members, fieldset };
}

function contextOf(elements: Candidate[]) {
  const context = new Set<Node>();
  for (const element of elements) {
    for (
      let node = element.parentNode;
      node;
      node = node instanceof ShadowRoot ? node.host : node.parentNode
    ) {
      context.add(node);
    }
    for (let node = composedParent(element); node; node = composedParent(node))
      context.add(node);
    if (isNative(element) && element.form) context.add(element.form);
  }
  return Array.from(context);
}

function sameNodes(left: Node[], right: Node[]) {
  return (
    left.length === right.length &&
    left.every((node, index) => node === right[index])
  );
}

function* candidates(
  root: Document | ShadowRoot,
  observe: (root: Document | ShadowRoot) => void,
): Iterable<Candidate> {
  observe(root);
  for (const element of root.querySelectorAll("*")) {
    if (element instanceof HTMLElement && element.matches(selector))
      yield element;
    if (element.shadowRoot) yield* candidates(element.shadowRoot, observe);
  }
}

function snapshot(element: Candidate, id: string): Row | null {
  if (!visible(element)) return null;
  const input = element instanceof HTMLInputElement ? element : null;
  const nativeManual = input !== null && manualInputTypes.has(input.type);
  const custom =
    customRoles.has(element.getAttribute("role") ?? "") &&
    !(element instanceof HTMLSelectElement);
  if (input && !inputTypes.has(input.type) && !nativeManual) return null;
  if (!isNative(element) && !custom && !element.isContentEditable) return null;

  let name = label(element);
  let members = [element];
  let anchor = element;
  let choice: Map<string, HTMLInputElement> | undefined;
  let unsupported =
    !isNative(element) ||
    custom ||
    nativeManual ||
    Boolean(input?.hasAttribute("list"));
  let existing = isNative(element) && Boolean(element.value);
  let required = isNative(element) && element.required;
  let type = isNative(element) ? element.type : "unsupported";
  let options: Field["options"] = [];

  if (
    element instanceof HTMLInputElement &&
    (type === "radio" || type === "checkbox")
  ) {
    const { members: group, fieldset } = choicesFor(element);
    const firstVisible = group.find(visible);
    if (firstVisible !== element) return null;
    const legend = fieldset?.querySelector<HTMLElement>(":scope > legend");
    const groupLabel = clean(legend?.innerText ?? "");
    anchor = fieldset ?? element;
    members = group;
    name = groupLabel || name;
    existing = group.some((member) => member.checked || member.indeterminate);
    required = group.some((member) => member.required);
    const labels = group.map(label);
    const values = group.map((member) => member.getAttribute("value") ?? "");
    unsupported ||=
      !groupLabel ||
      !element.name ||
      group.some(
        (member) => !visible(member) || member.closest("fieldset") !== fieldset,
      ) ||
      labels.some((item) => !item) ||
      values.some((value) => !value.trim()) ||
      new Set(labels).size !== group.length ||
      new Set(values).size !== group.length ||
      (type === "checkbox" && (group.length !== 1 || required));
    if (!unsupported) {
      choice = new Map(group.map((member) => [member.value, member]));
      options = group.map((member, index) => ({
        label: labels[index],
        value: member.value,
      }));
    }
  } else if (element instanceof HTMLSelectElement) {
    type = element.multiple ? "select-multiple" : "select-one";
    const allOptions = Array.from(element.options);
    options = allOptions
      .filter(
        (option) =>
          option.value &&
          !option.matches(":disabled") &&
          !option.hidden &&
          !option.closest("optgroup[hidden]"),
      )
      .map((option) => ({ label: clean(option.label), value: option.value }));
    unsupported ||=
      element.multiple ||
      !options.length ||
      new Set(allOptions.map((option) => option.value)).size !==
        allOptions.length;
  }
  if (!name) return null;

  const manualOnly =
    unsupported ||
    sensitive(element, name) ||
    members.some((member) => sensitive(member, label(member)));
  const field: Omit<Field, "id"> = {
    label: name,
    type,
    existingValuePresent: !manualOnly && existing,
    sensitive: manualOnly,
    required,
    maxLength:
      (element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement) &&
      element.maxLength >= 0
        ? element.maxLength
        : null,
    ...((element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement) &&
    element.minLength >= 0
      ? { minLength: element.minLength }
      : {}),
    ...(input
      ? {
          constraints: Object.fromEntries(
            ["min", "max", "step", "pattern", "multiple"].flatMap(
              (attribute) => {
                const value = input.getAttribute(attribute);
                return value === null ? [] : [[attribute, value]];
              },
            ),
          ),
        }
      : {}),
    options: manualOnly ? [] : options,
  };
  const fingerprint = JSON.stringify([
    field,
    members.map((member) => [
      stateAttributes.map((attribute) => member.getAttribute(attribute)),
      member instanceof HTMLInputElement && choice ? member.value : null,
    ]),
  ]);
  return {
    field: { ...field, id },
    anchor,
    elements: members,
    context: contextOf(members),
    fingerprint,
    choice,
  };
}

const changed = { ok: false, reason: "Field changed or already populated" };

function fill(row: Row, value: string) {
  const first = row.elements[0];
  const target = row.choice ? row.choice.get(value) : first;
  if (
    !target ||
    !isNative(target) ||
    !value.trim() ||
    (row.field.maxLength !== null && value.length > row.field.maxLength) ||
    (target instanceof HTMLSelectElement &&
      !row.field.options.some((option) => option.value === value))
  ) {
    return { ok: false, reason: "Invalid value" };
  }

  const prototype =
    target instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : target instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  const property = row.choice ? "checked" : "value";
  const setter = Object.getOwnPropertyDescriptor(prototype, property)?.set;
  if (!setter) return { ok: false, reason: "Unsupported field" };
  const intended = row.choice ? true : value;
  const read = () =>
    row.choice && target instanceof HTMLInputElement
      ? target.checked
      : target.value;
  const previous = read();
  const path = pathOf(target).join(".");
  const isCurrent = () =>
    visible(target) &&
    pathOf(target).join(".") === path &&
    sameNodes(row.context, contextOf(row.elements)) &&
    read() === intended;
  setter.call(target, intended);
  if (
    read() !== intended ||
    !target.validity.valid ||
    ("minLength" in target &&
      target.minLength >= 0 &&
      value.length < target.minLength)
  ) {
    setter.call(target, previous);
    return { ok: false, reason: "Value failed browser validation" };
  }

  target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  if (!isCurrent()) {
    return { ok: false, reason: "Site changed value; inspect manually" };
  }
  target.dispatchEvent(new Event("change", { bubbles: true }));
  if (isCurrent()) {
    target.dispatchEvent(new FocusEvent("blur", { composed: true }));
  }
  const ok = isCurrent() && target.validity.valid;
  return { ok, reason: ok ? "Filled" : "Site changed value; inspect manually" };
}

function sameRow(row: Row, current: Row) {
  return (
    row.anchor === current.anchor &&
    sameNodes(row.elements, current.elements) &&
    sameNodes(row.context, current.context) &&
    row.fingerprint === current.fingerprint
  );
}

function createBridge(): PageBridge {
  let scanId = "";
  let sessionId = "";
  let scannedUrl = "";
  let rows = new Map<string, Row>();
  let memberIds = new Map<Node, string>();
  let pendingChange: { first: number; latest: number } | undefined;
  let navigated = false;
  const retired = new Set<string>();

  function markChanged() {
    const now = performance.now();
    pendingChange = { first: pendingChange?.first ?? now, latest: now };
  }

  function collectChanges(records: MutationRecord[]) {
    if (!records.length) return;
    markChanged();
    const removed = new Set(
      records.flatMap((record) => Array.from(record.removedNodes)),
    );
    for (const record of records) {
      if (!record.attributeName || !controlAttributes.has(record.attributeName))
        continue;
      const id = memberIds.get(record.target);
      if (id) retired.add(id);
    }
    if (!removed.size) return;
    for (const [id, row] of rows) {
      if (
        removed.has(row.anchor) ||
        row.elements.some((node) => removed.has(node)) ||
        row.context.some((node) => removed.has(node))
      )
        retired.add(id);
    }
  }

  const observer = new MutationObserver(collectChanges);
  const observe = (root: Document | ShadowRoot) =>
    observer.observe(root, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
  const recordInput = (event: Event) => {
    markChanged();
    for (const node of event.composedPath()) {
      if (!(node instanceof Node)) continue;
      const id = memberIds.get(node);
      if (id) retired.add(id);
    }
  };
  document.addEventListener("input", recordInput, true);
  document.addEventListener("change", recordInput, true);
  const recordNavigation = () => {
    navigated = true;
    markChanged();
  };
  const navigation = (window as Window & { navigation?: EventTarget })
    .navigation;
  navigation?.addEventListener("currententrychange", recordNavigation);
  window.addEventListener("pagehide", recordNavigation);

  return {
    scan() {
      collectChanges(observer.takeRecords());
      observer.disconnect();
      const samePage = !navigated && scannedUrl === location.href;
      if (!samePage) sessionId = crypto.randomUUID();
      const previous = new Map(
        samePage
          ? Array.from(rows.values(), (row) => [row.elements[0], row] as const)
          : [],
      );
      const next = new Map<string, Row>();
      scanId = crypto.randomUUID();
      scannedUrl = location.href;
      for (const element of candidates(document, observe)) {
        const row = snapshot(element, "");
        if (!row) continue;
        const old = previous.get(element);
        row.field.id =
          old && !retired.has(old.field.id) && sameRow(old, row)
            ? old.field.id
            : "f-" + crypto.randomUUID();
        next.set(row.field.id, row);
      }
      rows = next;
      memberIds = new Map(
        Array.from(rows.values()).flatMap(({ elements, field }) =>
          elements.map((element) => [element, field.id] as const),
        ),
      );
      pendingChange = undefined;
      navigated = false;
      retired.clear();
      return {
        scanId,
        sessionId,
        url: scannedUrl,
        fields: Array.from(rows.values(), (row) => row.field),
      };
    },
    isCurrent(expectedScanId) {
      return (
        expectedScanId === scanId && !navigated && location.href === scannedUrl
      );
    },
    isDirty(expectedScanId, settleMs = 0) {
      collectChanges(observer.takeRecords());
      const now = performance.now();
      return (
        expectedScanId !== scanId ||
        location.href !== scannedUrl ||
        Boolean(
          pendingChange &&
          (now - pendingChange.latest >= settleMs ||
            now - pendingChange.first >= 1500),
        )
      );
    },
    fill(expectedId, fieldId, value) {
      if (expectedId !== scanId || navigated || location.href !== scannedUrl) {
        return { ok: false, reason: "Stale scan" };
      }
      collectChanges(observer.takeRecords());
      const row = rows.get(fieldId);
      if (!row) return { ok: false, reason: "Rescan" };

      const current = snapshot(row.elements[0], fieldId);
      if (
        !current ||
        retired.has(fieldId) ||
        row.field.sensitive ||
        current.field.sensitive ||
        row.field.existingValuePresent ||
        current.field.existingValuePresent ||
        !sameRow(row, current)
      )
        return changed;
      return fill(current, value);
    },
  };
}

export default defineUnlistedScript(() => {
  globalThis.applicationAgentStarter ??= createBridge();
});
