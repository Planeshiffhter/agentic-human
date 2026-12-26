import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";
import { R11_PRODUCTION_CATALOG } from "./lib/r11/catalog";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    env: { R11_INSTALLED_IDS: R11_PRODUCTION_CATALOG.map((entry) => entry.featureId).join(",") },
    setupFiles: ["./test/setup.ts"],
    include: ["**/*.test.{ts,tsx}"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "@core": path.resolve(__dirname, "core"),
    },
  },
});
