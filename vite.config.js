import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const browserSource = fileURLToPath(new URL("./web/", import.meta.url));
const sharedSource = fileURLToPath(new URL("./shared/", import.meta.url));
const dependencies = fileURLToPath(new URL("./node_modules/", import.meta.url));

export default defineConfig({
  root: browserSource,
  esbuild: { jsx: "automatic" },
  build: {
    outDir: fileURLToPath(new URL("./dist/", import.meta.url)),
    emptyOutDir: true
  },
  server: {
    fs: { allow: [browserSource, sharedSource, dependencies] }
  }
});
