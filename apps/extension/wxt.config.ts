import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Application Agent",
    version: "0.1.0",
    permissions: ["activeTab", "scripting", "storage", "sidePanel"],
    content_security_policy: {
      extension_pages:
        "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self' http://127.0.0.1:*; style-src 'self'; object-src 'none'; base-uri 'none'",
    },
    optional_host_permissions: ["http://127.0.0.1/*"],
    action: { default_title: "Application Agent" },
  },
});
