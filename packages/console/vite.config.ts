import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": `${root}src` },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/rpc": "http://127.0.0.1:8787",
      "/events": "http://127.0.0.1:8787",
    },
  },
});
