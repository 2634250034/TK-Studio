import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  plugins: [react(), tailwind()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/")) {
            if (id.includes("recharts") || id.includes("d3-")) return "charts";
            if (id.includes("motion")) return "motion";
            if (id.includes("@tanstack") || id.includes("@radix-ui"))
              return "controls";
            if (id.includes("zod")) return "validation";
            if (id.includes("/react-dom/") || id.includes("/react/"))
              return "react";
          }
        },
      },
    },
  },
  server: {
    fs: { deny: ["**/.local/**", "**/.env*", "**/.git/**", "**/*.pem"] },
  },
});
