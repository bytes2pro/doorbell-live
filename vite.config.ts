import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";

/** Convex bundles .wasm files itself. The tests need the password hasher's one too. */
const wasmForTests: Plugin = {
  name: "wasm-for-tests",
  enforce: "pre",
  load(id) {
    if (!id.endsWith(".wasm")) return null;
    const bytes = readFileSync(id).toString("base64");
    return `export default new WebAssembly.Module(Uint8Array.from(atob("${bytes}"), (c) => c.charCodeAt(0)));`;
  },
};

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "test" ? [wasmForTests] : [])],
  build: { target: "es2022", sourcemap: false },
  test: {
    include: ["convex/**/*.test.ts"],
    environment: "edge-runtime",
    env: { CONVEX_CLOUD_URL: "https://test.convex.cloud", CONVEX_SITE_URL: "https://test.convex.site" },
    server: { deps: { inline: ["convex-test", "password-hash-wasm"] } },
  },
}));
