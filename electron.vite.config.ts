import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Build configuration for the three Electron targets:
//  - main:    Node/Electron main process (bundled, native deps externalized)
//  - preload: sandboxed preload script (bundled to CommonJS)
//  - renderer: React + TypeScript UI served by Vite
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react()]
  }
})
