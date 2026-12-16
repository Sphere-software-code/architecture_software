// Builds the React app (app/src/main.tsx) into web/public/app; the server (web/spa.ts) reads .vite/manifest.json to link it.
// Styles are not built here: the app uses the site's Tailwind stylesheet (web/styles.css -> /app.css), which scans app/src too.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/app/',
  publicDir: false,
  build: {
    outDir: 'web/public/app',
    emptyOutDir: true,
    manifest: true,
    target: 'es2022',
    rolldownOptions: { input: 'app/src/main.tsx' },
  },
});
