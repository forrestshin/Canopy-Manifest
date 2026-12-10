import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'web',
  plugins: [tailwindcss()],
  build: {
    outDir: resolve('dist/web'), emptyOutDir: true,
    rolldownOptions: { output: { codeSplitting: {
      groups: [{ name: 'material-color', test: /[\\/]@material[\\/]material-color-utilities[\\/]/ }],
    } } },
  },
})
