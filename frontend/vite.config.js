import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,            // reachable from other machines on the LAN
    port: 1212,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:1213',
        changeOrigin: true,
        timeout: 0,
        proxyTimeout: 0,
      },
    },
  },
});

