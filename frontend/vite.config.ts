import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    strictPort: true,
    // No `changeOrigin`: like Nginx, pass the browser's `Host` header on. The
    // backend compares it with the page's address before it accepts a change.
    proxy: { '/api': { target: 'http://localhost:8080' } },
  },
  test: {
    include: ['src/**/*.spec.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
});
