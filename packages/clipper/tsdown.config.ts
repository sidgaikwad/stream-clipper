import { defineConfig } from "tsdown"

export default defineConfig({
  dts: {},
  // shorts is its own entry rather than part of the index: it needs sharp, a native module, and the API bundles the index.
  entry: { index: "src/index.ts", shorts: "src/shorts/index.ts" },
  minify: true,
  outDir: "dist",
})
