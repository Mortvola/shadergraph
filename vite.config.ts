import { defineConfig } from 'vite'
import wasm from 'vite-plugin-wasm'
import react from '@vitejs/plugin-react'
import viteTsconfigPaths from 'vite-tsconfig-paths'

// https://vitejs.dev/config/
export default defineConfig({
  base: '/',
  plugins: [
    wasm(),
    react({
      babel: {
        plugins: [
          ['@babel/plugin-proposal-decorators', { 'version': '2023-11' }],
        ],
      },
    }),
    viteTsconfigPaths(),
  ],
  css: {
    preprocessorOptions: {
      scss: {
        api: 'modern-compiler', // or "modern", "legacy"
      },
    },
  },
  server: {
    open: true,
    port: 3000,
    proxy: {
      '/fonts': 'http://localhost:3333',
      '/api': 'http://localhost:3333',
    },
  },
  build: {
    // minify: false,
    sourcemap: true,
  },
  esbuild: {
    supported: {
      'top-level-await': true,
    },
  },
})

