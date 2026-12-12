import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { viteSingleFile } from "vite-plugin-singlefile";
export default defineConfig(({ mode }) => ({
  plugins: [vue(), viteSingleFile()],
  build: { outDir: "dist/" + (mode === "sidebar" ? "sidebar" : "dashboard") },
}));
