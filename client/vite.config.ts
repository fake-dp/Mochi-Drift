import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

export default defineConfig({
  // Rapier 는 base64 내장(compat) 대신 별도 .wasm 파일로 받는다 (gzip 1.67 MB → 1.17 MB, 스트리밍 컴파일)
  plugins: [wasm()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../shared/src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    fs: {
      // shared/ 는 client 루트 밖에 있으므로 접근 허용
      allow: [fileURLToPath(new URL('..', import.meta.url))],
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // three.js 는 자주 바뀌지 않으므로 따로 묶어 배포 간 캐시가 유지되게 한다. Colyseus SDK 는 멀티에서만 동적 로드.
        manualChunks: (id) => {
          if (id.includes('node_modules/three/')) return 'three';
          if (id.includes('node_modules/@colyseus/')) return 'colyseus';
          if (id.includes('node_modules/@dimforge/')) return 'rapier';
          return undefined;
        },
      },
    },
  },
});
