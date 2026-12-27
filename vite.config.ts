import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
  // `npm run dev` reloads the page as you edit it. The rooms still come from `npm start`.
  server: { proxy: { '/room': { target: 'http://localhost:8787', ws: true } } },
})
