import { runGemini } from '../server/gemini.js';

export const config = { api: { bodyParser: { sizeLimit: '4mb' } } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try {
    res.status(200).json(await runGemini(process.env, req.body || {}));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
