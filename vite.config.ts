import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 纯静态站点：可直接部署到 Vercel / Cloudflare Pages，零后端依赖。
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1600,
  },
});
