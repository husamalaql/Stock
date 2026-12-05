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
        "inventory-details": "inventory-details.html",
        "inventoried-items": "inventoried-items.html",
        items: "items.html",
        settings: "settings.html",
        import: "import.html"
      }
    }
  }
});
