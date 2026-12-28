import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
  // Keeps every chess piece inside the stylesheet, so none loads late or goes missing offline.
  build: { assetsInlineLimit: 8192 },
  // `npm run dev` reloads the page as you edit it. The rooms still come from `npm start`.
  server: { proxy: Object.fromEntries(['/room', '/lobby'].map((path) => [path, { target: 'http://localhost:8787', ws: true }])) },
})
