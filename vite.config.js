import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const offline = mode === 'offline';
  return {
    plugins: [react(), ...(offline ? [viteSingleFile({ removeViteModuleLoader: true })] : [])],
    define: {
      __OFFLINE_BUILD__: JSON.stringify(offline)
    },
    build: {
      outDir: offline ? 'dist-offline' : 'dist',
      rollupOptions: offline ? {} : {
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
      // offline: don't copy public/ data files — they get inlined by scripts/build-offline.mjs
      copyPublicDir: !offline
    }
  };
});
