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

const adapters: Partial<Record<AtsPlatform, AtsAdapter>> = {
  greenhouse: {
    // A structured location includes data from the location picker.
    requiresManual: (control) =>
      greenhouseCoordinates.has(control.getAttribute("name") ?? ""),
  },
  lever: {
    requiresManual: (control) =>
      /^(?:consent(?:[.\[]|$)|compliancePolicyId$)/.test(
        control.getAttribute("name") ?? "",
      ),
  },
};

export function applicationAdapter(url: string): AtsAdapter | undefined {
  const platform = detectApplication(url);
  return platform ? adapters[platform] : undefined;
}
