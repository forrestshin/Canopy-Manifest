import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'web',
  plugins: [tailwindcss()],
  build: {
    // TypeScript emits the server-rendered UI under dist/web/src.
    outDir: resolve('dist/client'), emptyOutDir: true,
    rolldownOptions: { output: { codeSplitting: {
      groups: [{ name: 'material-color', test: /[\\/]@material[\\/]material-color-utilities[\\/]/ }],
    } } },
  },
})
