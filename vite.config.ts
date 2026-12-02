import { defineConfig } from "vitest/config";

// Tests only: `kaneo-plugin build` sets up its own Vite build.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    // Vitest hands tests an empty string for CSS by default; the page's own
    // stylesheet is real, so a test can check what its rules do (KAN-29).
    css: { include: [/web\.css/] },
  },
});
