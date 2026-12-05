import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { applicationAdapter, type AtsAdapter } from "../src/ats-adapters";
import { contactFieldKey, manual, type Field } from "../src/core";
import type { PageBridge } from "../src/page-client";

type NativeControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Candidate = HTMLElement;
type Row = {
  field: Field;
  anchor: Candidate;
  elements: Candidate[];
  context: Node[];
  guards: Element[];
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
const groups = "fieldset, [role='group'], [role='radiogroup']";
const textConstraints = [
  "type",
  "value",
  "required",
  "multiple",
  "pattern",
  "min",
  "max",
  "step",
  "minlength",
  "maxlength",
];
const stateAttributes = [
  "id",
  "name",
  "form",
  "autocomplete",
  "role",
  "aria-label",
  "aria-labelledby",
  "aria-required",
  "aria-checked",
  "aria-controls",
  "aria-activedescendant",
  "contenteditable",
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
  "data-honeypot",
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

function groupName(group: HTMLElement) {
  const legend = group.querySelector<HTMLElement>(":scope > legend");
  return label(group) || clean(legend?.innerText ?? "");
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
    bounds.right + window.scrollX <= 0 ||
    bounds.bottom + window.scrollY <= 0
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
      style.contentVisibility === "hidden" ||
      /^rect\(0px, 0px, 0px, 0px\)$/.test(style.clip) ||
      ancestor.matches(
        "[hidden], [inert], [data-honeypot], [aria-hidden='true' i], [aria-disabled='true' i], [aria-readonly='true' i]",
      )
    )
      return false;
  }
  return true;
}

function honeypot(element: Candidate, name: string) {
  const marker = [name, element.id, element.getAttribute("name")].join(" ");
  return /\b(?:honey[ _-]?pot|spam[ _-]?trap|leave (?:this|the) field (?:blank|empty)|do not fill (?:this|the) field)\b/i.test(
    marker.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "),
  );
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
  const group = input.closest<HTMLElement>(groups);
  if (!input.name) return { members: [input], group };
  const members = Array.from(
    treeScope(input)?.querySelectorAll<HTMLInputElement>("input") ?? [],
  ).filter(
    (member) =>
      member.type === input.type &&
      member.name === input.name &&
      member.form === input.form &&
      (input.type === "radio" || member.closest(groups) === group),
  );
  return { members, group };
}

function listboxOptions(element: Candidate): Field["options"] {
  const listbox = treeScope(element)?.getElementById(
    element.getAttribute("aria-controls") ?? "",
  );
  if (!listbox?.matches("[role='listbox']") || !visible(listbox)) return [];
  return Array.from(listbox.querySelectorAll<HTMLElement>("[role='option']"))
    .filter(visible)
    .flatMap((option) => {
      const name = label(option) || clean(option.innerText);
      return name ? [{ label: name, value: name }] : [];
    });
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

function snapshot(
  element: Candidate,
  id: string,
  adapter: AtsAdapter | undefined,
): Row | null {
  if (!visible(element)) return null;
  const input = element instanceof HTMLInputElement ? element : null;
  const nativeManual = input !== null && manualInputTypes.has(input.type);
  const custom =
    customRoles.has(element.getAttribute("role") ?? "") &&
    !(element instanceof HTMLSelectElement);
  if (input && !inputTypes.has(input.type) && !nativeManual) return null;
  if (!isNative(element) && !custom && !element.isContentEditable) return null;
  if (!isNative(element) && !custom && !element.hasAttribute("contenteditable"))
    return null;

  let name = label(element);
  if (honeypot(element, name)) return null;
  let members = [element];
  let anchor = element;
  let choice: Map<string, HTMLInputElement> | undefined;
  let unsupported =
    !isNative(element) ||
    custom ||
    nativeManual ||
    Boolean(input?.hasAttribute("list"));
  let existing = isNative(element)
    ? Boolean(element.value)
    : element.isContentEditable
      ? Boolean(clean(element.innerText))
      : element.getAttribute("aria-checked") === "true";
  let required =
    (isNative(element) && element.required) ||
    element.matches("[aria-required='true' i]");
  let type = isNative(element)
    ? element.type
    : element.getAttribute("role") || "contenteditable";
  let options = element.matches("[role='combobox']")
    ? listboxOptions(element)
    : [];

  if (
    element instanceof HTMLInputElement &&
    (type === "radio" || type === "checkbox")
  ) {
    const { members: group, group: container } = choicesFor(element);
    const firstVisible = group.find(
      (member) => visible(member) && !honeypot(member, label(member)),
    );
    if (firstVisible !== element) return null;
    const groupLabel = container ? groupName(container) : "";
    anchor = container ?? element;
    members = group;
    name = groupLabel || name;
    existing = group.some((member) => member.checked || member.indeterminate);
    required ||=
      Boolean(container?.matches("[aria-required='true' i]")) ||
      group.some(
        (member) =>
          member.required || member.matches("[aria-required='true' i]"),
      );
    const labels = group.map(label);
    const values = group.map((member) => member.getAttribute("value") ?? "");
    unsupported ||=
      !groupLabel ||
      !element.name ||
      group.some(
        (member) =>
          !visible(member) ||
          honeypot(member, label(member)) ||
          member.closest(groups) !== container,
      ) ||
      labels.some((item) => !item) ||
      values.some((value) => !value.trim()) ||
      new Set(labels).size !== group.length ||
      new Set(values).size !== group.length ||
      (type === "checkbox" && (group.length !== 1 || required));
    options = group.flatMap((member, index) =>
      labels[index] &&
      values[index].trim() &&
      visible(member) &&
      !honeypot(member, labels[index])
        ? [{ label: labels[index], value: values[index] }]
        : [],
    );
    if (!unsupported)
      choice = new Map(group.map((member) => [member.value, member]));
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
  const named = Boolean(name);
  const context = contextOf(members);
  const guards = new Set<Element>();
  for (const member of members) {
    for (const reference of labelReferences(member)) guards.add(reference);
    if (isNative(member)) {
      for (const label of member.labels ?? []) guards.add(label);
    }
  }
  for (const node of context) {
    if (!(node instanceof HTMLElement) || !node.matches(groups)) continue;
    guards.add(node);
    for (const reference of labelReferences(node)) guards.add(reference);
    const legend = node.querySelector(":scope > legend");
    if (legend) guards.add(legend);
  }
  if (element instanceof HTMLSelectElement) {
    for (const option of element.querySelectorAll("option, optgroup"))
      guards.add(option);
  }
  const protectedField =
    input?.type === "password" ||
    members.some((member) =>
      adapter?.requiresManual(member, context, groupName),
    ) ||
    (named && sensitive(element, name)) ||
    members.some((member) => sensitive(member, label(member))) ||
    context.some((node) => {
      if (!(node instanceof HTMLElement) || !node.matches(groups)) return false;
      const name = groupName(node);
      return Boolean(name) && sensitive(node, name);
    });
  const manualOnly = !named || unsupported || protectedField;
  const contactKey =
    !manualOnly &&
    input &&
    !context.some(
      (node) =>
        node instanceof HTMLElement &&
        node.matches(groups) &&
        /\b(?:references?|referees?|emergency|supervisor|recruiter)\b/i.test(
          groupName(node),
        ),
    )
      ? contactFieldKey(name, input.type, input.getAttribute("autocomplete"))
      : undefined;
  const field: Omit<Field, "id"> = {
    label: name || "Unlabeled field",
    ...(contactKey && { contactKey }),
    type,
    existingValuePresent: !protectedField && existing,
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
    options: protectedField ? [] : options,
  };
  const fingerprint = JSON.stringify([
    { ...field, existingValuePresent: undefined },
    members.map((member) => [
      stateAttributes.map((attribute) => member.getAttribute(attribute)),
      member instanceof HTMLInputElement && choice ? member.value : null,
    ]),
  ]);
  return {
    field: { ...field, id },
    anchor,
    elements: members,
    context,
    guards: [...guards],
    fingerprint,
    choice,
  };
}

const changed = { ok: false, reason: "Field changed or already populated" };

function validTextValue(
  target: HTMLInputElement | HTMLTextAreaElement,
  setter: (value: string) => void,
  value: string,
) {
  const probe = document.createElement(target.localName) as typeof target;
  for (const attribute of textConstraints) {
    const current = target.getAttribute(attribute);
    if (current !== null) probe.setAttribute(attribute, current);
  }
  setter.call(probe, value);
  return (
    probe.value === value &&
    probe.validity.valid &&
    (probe.minLength < 0 || value.length >= probe.minLength)
  );
}

function fill(
  row: Row,
  value: string,
  adapter: AtsAdapter | undefined,
  sessionIsCurrent: () => boolean,
) {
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
  if (
    target.validity.customError ||
    (!row.choice &&
      !(target instanceof HTMLSelectElement) &&
      !validTextValue(target, setter, value))
  )
    return { ok: false, reason: "Value failed browser validation" };

  const intended = row.choice ? true : value;
  const read = () =>
    row.choice && target instanceof HTMLInputElement
      ? target.checked
      : target.value;
  const previous = read();
  const path = pathOf(target).join(".");
  const isCurrent = () => {
    if (
      !sessionIsCurrent() ||
      read() !== intended ||
      !target.validity.valid ||
      pathOf(target).join(".") !== path
    )
      return false;
    const current = snapshot(first, row.field.id, adapter);
    return current !== null && sameRow(row, current);
  };
  setter.call(target, intended);
  if (read() !== intended || !target.validity.valid) {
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
  const ok = isCurrent();
  return { ok, reason: ok ? "Filled" : "Site changed value; inspect manually" };
}

function sameRow(row: Row, current: Row) {
  return (
    row.anchor === current.anchor &&
    sameNodes(row.elements, current.elements) &&
    sameNodes(row.context, current.context) &&
    sameNodes(row.guards, current.guards) &&
    row.fingerprint === current.fingerprint
  );
}

function createBridge(): PageBridge {
  let scanId = "";
  let sessionId = "";
  let scannedUrl = "";
  let adapter: AtsAdapter | undefined;
  let rows = new Map<string, Row>();
  let memberIds = new Map<Node, string>();
  let guardedIds = new Map<Element, Set<string>>();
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
      if (record.attributeName && controlAttributes.has(record.attributeName)) {
        const id = memberIds.get(record.target);
        if (id) retired.add(id);
      }
      // Retire options and label references edited and restored between scans.
      // A group container's other fields can change independently.
      let node =
        record.target instanceof Element
          ? record.target
          : record.target.parentElement;
      while (node) {
        if (
          !node.matches(groups) ||
          (node === record.target && record.type === "attributes")
        ) {
          for (const id of guardedIds.get(node) ?? []) retired.add(id);
        }
        node = node.parentElement;
      }
    }
    if (!removed.size) return;
    for (const [id, row] of rows) {
      if (
        removed.has(row.anchor) ||
        row.elements.some((node) => removed.has(node)) ||
        row.guards.some((node) => removed.has(node)) ||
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
      adapter = applicationAdapter(scannedUrl);
      for (const element of candidates(document, observe)) {
        const row = snapshot(element, "", adapter);
        if (!row) continue;
        const old = previous.get(element);
        row.field.id =
          old &&
          !retired.has(old.field.id) &&
          old.field.existingValuePresent === row.field.existingValuePresent &&
          sameRow(old, row)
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
      guardedIds = new Map();
      for (const { field, guards } of rows.values()) {
        for (const guard of guards) {
          const ids = guardedIds.get(guard) ?? new Set<string>();
          ids.add(field.id);
          guardedIds.set(guard, ids);
        }
      }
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

      const current = snapshot(row.elements[0], fieldId, adapter);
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
      return fill(
        current,
        value,
        adapter,
        () =>
          !navigated && location.href === scannedUrl && expectedId === scanId,
      );
    },
  };
}

export default defineUnlistedScript(() => {
  globalThis.applicationAgentStarter ??= createBridge();
});
