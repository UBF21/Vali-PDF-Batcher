import path from "node:path";
/// <reference types="vitest/config" />
import { configDefaults } from "vitest/config";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  // Los specs renderizan listas de cientos de filas en jsdom: con la máquina cargada (varios procesos a la vez) 5 s no bastan; la
  // causa de los fallos intermitentes era el tiempo límite por defecto, no la lógica.
  // scripts/*.spec.mjs usan node:test (se corren con `node --test` en el CI), no vitest.
  test: { exclude: [...configDefaults.exclude, "e2e/**", "scripts/**"], setupFiles: ["./src/test-setup.ts"], testTimeout: 30000, hookTimeout: 30000 },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
