import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      input: {
        // Second entry: the standalone Pulse chat app (chat.html +
        // manifest-pulse.webmanifest install as their own icon).
        main: "index.html",
        chat: "chat.html",
      },
      output: {
        // Split third-party libs from app code — the vendor chunk is
        // cached across deploys and page chunks stay small.
        manualChunks(id) {
          // jspdf + html-to-image are only used when printing a receipt —
          // keep them out of the eager vendor bundle (dynamically imported
          // by lib/receiptPdf.js on the first print).
          if (/node_modules[\\/](jspdf|html-to-image)[\\/]/.test(id))
            return "receipt-print";
          if (id.includes("node_modules")) return "vendor";
        },
      },
    },
  },
})
