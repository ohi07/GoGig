import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const target = `http://127.0.0.1:${process.env.GOGIG_API_PORT || 5000}`
export default defineConfig({
  plugins: [react()],
  publicDir: (process.env.VITE_GOGIG_REVIEW_PREVIEW === 'true' || process.env.VITE_GOGIG_PUBLIC_TEST === 'true') ? false : 'public',
  server: {
    port: 5173,
    proxy: {
      '/api': { target },
      '/uploads': { target },
    },
  },
})
