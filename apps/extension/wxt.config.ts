import { defineConfig } from "wxt";
import { ATS_PLATFORMS } from "./src/ats";

const version = "0.1.1";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  hooks: {
    "entrypoints:resolved": (_, entrypoints) => {
      const background = entrypoints.find(({ type }) => type === "background");
      // Chrome can retain the old worker for a reloaded unpacked extension.
      if (background)
        background.name = `background-${version.replaceAll(".", "-")}`;
    },
  },
  manifest: {
    name: "Application Agent",
    version,
    minimum_chrome_version: "116",
    permissions: ["activeTab", "scripting", "storage", "sidePanel"],
    content_security_policy: {
      extension_pages:
        "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self' http://127.0.0.1:*; style-src 'self'; object-src 'none'; base-uri 'none'",
    },
    optional_host_permissions: [
      "http://127.0.0.1/*",
      ...Object.values(ATS_PLATFORMS).flatMap(({ origins }) => [...origins]),
    ],
    action: { default_title: "Application Agent" },
  },
});
