import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (err, _req, res) => {
            if (!res.headersSent) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  status: 'error',
                  code: 'BACKEND_UNREACHABLE',
                  message: `ForgeFlow backend API server (http://localhost:5000) is unreachable (${err.code || err.message}). Start the backend server in server/ (npm run dev).`,
                })
              );
            }
          });
        },
      },
    },
  },
});
