import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY || 'http://127.0.0.1:8317',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2022',
    // Expand nested appearance rules for WebViews without native CSS nesting.
    cssTarget: 'chrome105',
    chunkSizeWarningLimit: 800,
  },
});
