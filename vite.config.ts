import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * lite 单文件内联：老 WebView（虚拟安卓 ALink）连加载页都不出，
 * 疑似 ES module / 多文件资源加载失败。lite 构建把 JS/CSS 全内联进
 * index.html 并输出 IIFE 非 module 脚本，esbuild 降级 ES2017。
 */
function inlineSingleFile(): Plugin {
  return {
    name: 'inline-single-file',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset') return;
      let source = String(html.source);
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (fileName === 'index.html') continue;
        if (chunk.type === 'chunk' && fileName.endsWith('.js')) {
          const code = chunk.code.replace(/<\/script>/g, '<\\/script>');
          // 内联脚本 defer 无效：移到 body 末尾，保证 #root 已存在（module 原本自动延后）
          source = source.replace(
            new RegExp(`<script[^>]*src="[^"]*${fileName.split('/').pop()}"[^>]*></script>`),
            '',
          );
          source = source.replace('</body>', () => `<script>${code}</script></body>`);
          delete bundle[fileName];
        } else if (chunk.type === 'asset' && fileName.endsWith('.css')) {
          source = source.replace(
            new RegExp(`<link[^>]*href="[^"]*${fileName.split('/').pop()}"[^>]*>`),
            () => `<style>${String(chunk.source)}</style>`,
          );
          delete bundle[fileName];
        }
      }
      source = source.replace(/<link rel="(icon|apple-touch-icon|manifest)"[^>]*>/g, '');
      html.source = source;
    },
  };
}

export default defineConfig(({ mode }) => {
  const lite = mode === 'lite' || mode === 'webgl1';
  const webgl1 = mode === 'webgl1'; // three 0.162 降版：WebGL1 兼容（ALink 若无 WebGL2）
  return {
    plugins: [react(), ...(lite ? [inlineSingleFile()] : [])],
    base: './',
    ...(webgl1
      ? { resolve: { alias: [
          { find: /^three\/examples\/(.*)$/, replacement: 'three-webgl1/examples/$1' },
          { find: /^three$/, replacement: 'three-webgl1' },
        ] } }
      : {}),
    build: {
      target: lite ? 'es2017' : 'es2020',
      chunkSizeWarningLimit: 1600,
      ...(lite
        ? {
            cssCodeSplit: false,
            assetsInlineLimit: 100 * 1024 * 1024,
            rollupOptions: {
              output: { format: 'iife' as const, inlineDynamicImports: true },
            },
          }
        : {}),
    },
    esbuild: lite ? { target: 'es2017' } : undefined,
  };
});
