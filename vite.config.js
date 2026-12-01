import { defineConfig } from "vite";

export default defineConfig({
  appType: "mpa",
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: "index.html",
        dashboard: "dashboard.html",
        item: "item.html",
        items: "items.html",
        settings: "settings.html",
        import: "import.html"
      }
    }
  }
});
