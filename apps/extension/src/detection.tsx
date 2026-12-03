import { useEffect, useState } from "react";
import { ATS_PLATFORMS, atsPlatforms, type AtsPlatform } from "./ats";

export function ApplicationDetection() {
  const [grants, setGrants] = useState<string[]>([]);
  const [pending, setPending] = useState<AtsPlatform>();
  const [status, setStatus] = useState("");

  useEffect(() => {
    const refresh = () => {
      void chrome.permissions
        .getAll()
        .then(({ origins }) => setGrants(origins ?? []))
        .catch(() => setStatus("Could not read detection permissions."));
    };
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    refresh();
    return () => {
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
    };
  }, []);

  function toggle(platform: AtsPlatform, enabling: boolean) {
    const { name, origins } = ATS_PLATFORMS[platform];
    setPending(platform);
    // Keep request() in the click handler. Chrome requires a user gesture.
    const request = enabling
      ? chrome.permissions.request({ origins: [...origins] })
      : chrome.permissions.remove({ origins: [...origins] });
    void request
      .then((changed) => {
        setStatus(
          changed
            ? `${name} detection ${enabling ? "enabled" : "disabled"}.`
            : `No permission change for ${name}.`,
        );
      })
      .catch(() => setStatus(`Could not update ${name} permissions.`))
      .finally(() => setPending(undefined));
  }

  return (
    <details>
      <summary>Application detection</summary>
      <p>
        Show a toolbar badge on recognized job pages. Detection uses the page
        URL and leaves scanning to you.
      </p>
      {atsPlatforms.map((platform) => {
        const { name, origins } = ATS_PLATFORMS[platform];
        const enabled = origins.some((origin) => grants.includes(origin));
        return (
          <label key={platform}>
            <input
              type="checkbox"
              checked={enabled}
              disabled={pending !== undefined}
              onChange={(event) => toggle(platform, event.target.checked)}
            />{" "}
            {name}
          </label>
        );
      })}
      <p aria-live="polite">{status}</p>
    </details>
  );
}
