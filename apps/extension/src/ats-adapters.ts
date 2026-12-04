import { detectApplication, type AtsPlatform } from "./ats";

export type AtsAdapter = {
  requiresManual(
    control: HTMLElement,
    context: readonly Node[],
    accessibleName: (element: HTMLElement) => string,
  ): boolean;
};

const greenhouseCoordinates = new Set([
  "location",
  "latitude",
  "longitude",
  "country_short_name",
]);

const adapters: Record<AtsPlatform, AtsAdapter> = {
  greenhouse: {
    // A structured location includes data from the location picker.
    requiresManual: (control) =>
      greenhouseCoordinates.has(control.getAttribute("name") ?? ""),
  },
  lever: {
    requiresManual: (control) => {
      const name = control.getAttribute("name");
      return (
        name === "compliancePolicyId" || /^consent(?:\.|\[|$)/.test(name ?? "")
      );
    },
  },
  ashby: {
    // This system field is an attachment even if an integration renders it as text.
    requiresManual: (control) =>
      control.getAttribute("name") === "_systemfield_resume",
  },
  workday: {
    // The wizard can place neutral field labels inside disclosure or agreement steps.
    requiresManual: (_control, context, accessibleName) =>
      context.some(
        (node) =>
          node instanceof HTMLElement &&
          node.matches("fieldset, section, [role='group'], [role='region']") &&
          /^(?:(?:self[- ]identification|voluntary disclosures?)|terms and conditions)$/i.test(
            accessibleName(node),
          ),
      ),
  },
};

export function applicationAdapter(url: string): AtsAdapter | undefined {
  const platform = detectApplication(url);
  return platform ? adapters[platform] : undefined;
}
