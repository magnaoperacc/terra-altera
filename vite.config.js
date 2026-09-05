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
      chunkSizeWarningLimit: 4000,
      // offline: don't copy public/ data files — they get inlined by scripts/build-offline.mjs
      copyPublicDir: !offline
    }
  };
});
