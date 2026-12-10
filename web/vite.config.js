// Three pages (teacher, student, recap) built to web/dist. Built on a laptop, never on the VM.
// `npm run dev` proxies /api, /ws and /content to the Node server on :8080.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const backend = process.env.LP_BACKEND || 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  appType: 'mpa',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        teacher: resolve(import.meta.dirname, 'teacher/index.html'),
        student: resolve(import.meta.dirname, 'student/index.html'),
        recap: resolve(import.meta.dirname, 'recap/index.html')
      }
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/content': backend,
      '/ws': { target: backend, ws: true }
    }
  }
});
