import { defineConfig } from "vitest/config";

// Tests only: `kaneo-plugin build` sets up its own Vite build.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
