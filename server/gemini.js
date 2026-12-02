// Shared Gemini proxy logic (used by the Vercel function and the Vite dev server).
// The API key only ever lives on the server side.
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export async function runGemini(env, { task, image, mime = 'image/jpeg', prompt = '', aspect = '1:1' }) {
  const key = (env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
  if (!key) throw new Error('GEMINI_API_KEY is not set on the server. Add it to .env (local) or Vercel env vars.');

  let model, body;
  if (task === 'cutout') {
    if (!image) throw new Error('No image provided');
model = env.GEMINI_SEG_MODEL || 'gemini-3.5-flash-lite';
    body = {
      contents: [{ parts: [
        { inlineData: { mimeType: mime, data: image } },
        { text: 'Give the segmentation masks for the main product, including all of its parts and any accessories shown with it, but not the background, shadows or watermarks. Output a JSON list of segmentation masks where each entry contains the 2D bounding box in the key "box_2d", the segmentation mask in key "mask", and the text label in the key "label".' },
      ] }],
      generationConfig: { responseMimeType: 'application/json' },
    };
  } else if (task === 'background') {
    if (!prompt.trim()) throw new Error('Describe the background you want');
    model = env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
    body = {
      contents: [{ parts: [{ text: `Create a photorealistic backdrop for product photography: ${prompt.slice(0, 400)}. The scene must be empty: no products, people, text or logos. Keep a clear open area in the center where a product can be placed. Soft, even lighting.` }] }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect } },
    };
  } else throw new Error('Unknown task');

  const r = await fetch(`${BASE}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${j.error?.message || 'Gemini error ' + r.status} ${JSON.stringify(j.error?.details || '')}`.slice(0, 400));
  const parts = j.candidates?.[0]?.content?.parts || [];

  if (task === 'cutout') {
    const text = parts.map((p) => p.text || '').join('').replace(/```json|```/g, '').trim();
    try { return { masks: JSON.parse(text) }; } catch { throw new Error('Gemini returned an unreadable mask. Try again.'); }
  }
  const part = parts.find((p) => p.inlineData || p.inline_data);
  const d = part?.inlineData || part?.inline_data;
  if (!d) throw new Error('Gemini returned no image (it may have been blocked). Try a different description.');
  return { image: d.data, mime: d.mimeType || d.mime_type || 'image/png' };
}
