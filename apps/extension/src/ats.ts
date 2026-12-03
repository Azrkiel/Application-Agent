export const ATS_PLATFORMS = {
  greenhouse: {
    name: "Greenhouse",
    origins: [
      "https://boards.greenhouse.io/*",
      "https://job-boards.greenhouse.io/*",
    ],
  },
  lever: {
    name: "Lever",
    origins: ["https://jobs.lever.co/*", "https://jobs.eu.lever.co/*"],
  },
  ashby: {
    name: "Ashby",
    origins: ["https://jobs.ashbyhq.com/*"],
  },
  workday: {
    name: "Workday",
    origins: ["https://*.myworkdayjobs.com/*"],
  },
} as const;

export type AtsPlatform = keyof typeof ATS_PLATFORMS;
export const atsPlatforms = Object.keys(ATS_PLATFORMS) as AtsPlatform[];
const boards = /^[a-z0-9][a-z0-9_-]*$/i;
const jobId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// Identify job-specific URLs on known hosted boards. Restricting the receipt
// to the URL keeps the background out of application content entirely.
export function detectApplication(
  url: string | undefined,
): AtsPlatform | undefined {
  if (!url) return;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.port ||
    parsed.username ||
    parsed.password
  )
    return;
  const { hostname, pathname } = parsed;
  const segments = pathname.slice(1).replace(/\/$/, "").split("/");
  const [board, job, action] = segments;
  if (!boards.test(board)) return;

  if (
    hostname === "boards.greenhouse.io" ||
    hostname === "job-boards.greenhouse.io"
  ) {
    if (job === "jobs" && /^\d+$/.test(action ?? "") && segments.length === 3)
      return "greenhouse";
  }
  if (hostname === "jobs.lever.co" || hostname === "jobs.eu.lever.co") {
    if (
      jobId.test(job ?? "") &&
      (segments.length === 2 || (segments.length === 3 && action === "apply"))
    )
      return "lever";
  }
  if (hostname === "jobs.ashbyhq.com") {
    if (
      jobId.test(job ?? "") &&
      (segments.length === 2 ||
        (segments.length === 3 && action === "application"))
    )
      return "ashby";
  }
  if (/^[a-z0-9][a-z0-9-]*\.wd\d+\.myworkdayjobs\.com$/.test(hostname)) {
    const path = /^[a-z]{2}-[a-z]{2}$/i.test(board)
      ? segments.slice(1)
      : segments;
    const [site, route, location, slug, tail] = path;
    if (
      boards.test(site ?? "") &&
      route === "job" &&
      location &&
      /^[a-z0-9_%.-]+_[a-z]*\d+[a-z0-9_-]*$/i.test(slug ?? "") &&
      (path.length === 4 || (path.length === 5 && tail === "apply"))
    )
      return "workday";
  }
}
