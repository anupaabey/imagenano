import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { runGemini } from './server/gemini.js';

// Serves /api/gemini during `npm run dev` so no Vercel CLI is needed.
const geminiDev = (env) => ({
  name: 'gemini-dev',
  configureServer(server) {
    server.middlewares.use('/api/gemini', (req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', async () => {
        res.setHeader('Content-Type', 'application/json');
        try {
          res.end(JSON.stringify(await runGemini(env, JSON.parse(raw || '{}'))));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: e.message }));
        }
      });
    });
  },
});

export default defineConfig(({ mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), '') };
  return {
    plugins: [react(), geminiDev(env)],
    optimizeDeps: { exclude: ['@imgly/background-removal', 'onnxruntime-web'] },
  };
});
