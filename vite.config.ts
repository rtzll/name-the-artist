import { defineConfig } from "vite";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [tailwindcss(), reactRouter()],
  optimizeDeps: {
    // React Router supplies HTML dynamically, so scan its UI entry points.
    entries: ["app/root.tsx", "app/routes/**/*.tsx"],
  },
});
