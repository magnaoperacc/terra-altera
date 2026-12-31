import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { adminStore } from './server/admin/store.mjs';
import { adminBackend } from './scripts/admin-dev-plugin.mjs';
import { seoPlugin } from './scripts/seo.mjs';
import { securityHeadersPlugin } from './scripts/security-headers.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

function viewerShellDevPlugin() {
  return {
    name: 'terra-altera-viewer-shell-dev',
    configureServer(server) {
      server.middlewares.use('/viewer-shell.html', (_req, res, next) => {
        const p = resolve(process.cwd(), 'dist/viewer-shell.html');
        if (!existsSync(p)) { next(); return; }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(readFileSync(p, 'utf8'));
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const offline = mode === 'offline';
  const viewer = mode === 'viewer';
  const singleFile = offline || viewer;
  return {
    plugins: [
      adminBackend(),
      viewerShellDevPlugin(),
      react(),
      ...(singleFile ? [viteSingleFile({ removeViteModuleLoader: true })] : [seoPlugin(), securityHeadersPlugin()])
    ],
    define: {
      __OFFLINE_BUILD__: JSON.stringify(singleFile)
    },
    server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/admin-data/**', '**/review-data/**', `${adminStore.directory}/**`] }, host: '127.0.0.1', port: 5173, strictPort: true },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true },
    build: {
      outDir: offline ? 'dist-offline' : viewer ? 'dist-viewer' : 'dist',
      rollupOptions: singleFile ? {} : {
        output: {
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            if (!id.includes('/node_modules/')) return;
            if (id.includes('/three/')) return 'three';
            if (id.includes('/three-geojson-geometry/') || id.includes('/earcut/')) return 'geometry';
            if (id.includes('/globe.gl/') || id.includes('/three-globe/')) return 'globe';
          }
        }
      },
      // offline/viewer: don't copy public/ data files — embedded separately when needed
      copyPublicDir: !singleFile
    }
  };
});
