import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
export default defineConfig({
  plugins: [vue()],
  server: { proxy: { "/api": "http://127.0.0.1:8096" } },
  // Keep max-width media queries usable in older DingTalk WebViews after minification.
  build: { chunkSizeWarningLimit: 1200, cssTarget: ["chrome90", "safari14"] },
});
