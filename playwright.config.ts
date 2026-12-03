import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  use: { actionTimeout: 10000 },
  webServer: {
    command:
      "python3 -m http.server 8765 --bind 127.0.0.1 --directory prototype",
    url: "http://127.0.0.1:8765/demo-application.html",
    reuseExistingServer: false,
  },
});
