import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'client'),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      '@': path.resolve(__dirname, 'client/src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/client'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('three.core')) {
            return 'three-core';
          }
          if (id.includes('node_modules/three/') || id.includes('node_modules\\three\\')) {
            return 'three-vendor';
          }
          if (
            id.includes('node_modules/@xyflow/') ||
            id.includes('node_modules\\@xyflow\\') ||
            id.includes('node_modules/@dagrejs/') ||
            id.includes('node_modules\\@dagrejs\\')
          ) {
            return 'flow-vendor';
          }
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules\\react\\') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules\\react-dom\\')
          ) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
