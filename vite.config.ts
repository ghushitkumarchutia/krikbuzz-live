import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const target = "http://127.0.0.1:" + (process.env.PORT ?? 3000);
const proxy = { "/api": target, "/ws": { target, ws: true } };

export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss()],
  build: { manifest: true, outDir: "../dist/web", emptyOutDir: true },
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    cors: false,
    fs: { allow: [".", "../node_modules", "../shared"] },
    proxy,
  },
  preview: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    cors: false,
    proxy,
  },
});
