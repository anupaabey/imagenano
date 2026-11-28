import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // onnxruntime-web ships its own wasm/worker assets; don't pre-bundle it
  optimizeDeps: { exclude: ['@imgly/background-removal', 'onnxruntime-web'] },
});
