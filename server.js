'use strict';
/* =====================================================================
   Business Card Storage — scan, save, search, share, export.
   Pattern follows Abel's other apps (Glimpse / GIRTHY / FORGE):
   plain Node + Express, `npm start`, reads $PORT (Railway), no build step.

   Storage: data/cards.json + data/photos/ on the server. Railway's disk
   is ephemeral, so the client ALSO keeps a full copy in localStorage and
   re-syncs it to the server — if the server ever restarts empty, the
   browser restores the cards. Photos are stored server-side only.

   Scan: photo upload -> if GEMINI_API_KEY is set, Gemini vision reads
   the card and returns the fields for the user to check; without a key
   the user types the fields in with the photo beside them. Nothing is
   ever saved without the user checking it first.
   ===================================================================== */
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = path.join(__dirname, 'data');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const DB_FILE = path.join(DATA_DIR, 'cards.json');
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';

fs.mkdirSync(PHOTO_DIR, { recursive: true });

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/photos', express.static(PHOTO_DIR));

/* ------------------------------ store ------------------------------ */
function loadCards() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}
function saveCards(cards) {
  fs.writeFileSync(DB_FILE, JSON.stringify(cards, null, 2));
}
function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function cleanCard(c) {
  const s = v => (typeof v === 'string' ? v.trim() : '');
  const tags = Array.isArray(c.tags) ? c.tags.map(t => String(t).trim()).filter(Boolean)
    : String(c.tags || '').split(',').map(t => t.trim()).filter(Boolean);
  return {
    id: c.id || newId(),
    name: s(c.name), title: s(c.title), company: s(c.company),
    phone: s(c.phone), email: s(c.email), website: s(c.website),
    address: s(c.address), notes: s(c.notes),
    metWhere: s(c.metWhere), metWhen: s(c.metWhen),
    tags, favorite: !!c.favorite,
    photoFront: s(c.photoFront), photoBack: s(c.photoBack),
    createdAt: c.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/* ------------------------------ API -------------------------------- */
app.get('/api/cards', (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  const tag = (req.query.tag || '').toLowerCase();
  let cards = loadCards();
  if (req.query.favorite === '1') cards = cards.filter(c => c.favorite);
  if (tag) cards = cards.filter(c => c.tags.some(t => t.toLowerCase() === tag));
  if (q) {
    cards = cards.filter(c =>
      [c.name, c.title, c.company, c.phone, c.email, c.website, c.address, c.notes, c.metWhere, c.tags.join(' ')]
        .join(' ').toLowerCase().includes(q));
  }
  const sort = req.query.sort || 'newest';
  cards.sort((a, b) => sort === 'az'
    ? (a.name || '').localeCompare(b.name || '')
    : (b.createdAt || '').localeCompare(a.createdAt || ''));
  res.json(cards);
});

app.get('/api/cards/:id', (req, res) => {
  const card = loadCards().find(c => c.id === req.params.id);
  if (!card) return res.status(404).json({ error: 'not found' });
  res.json(card);
});

app.post('/api/cards', (req, res) => {
  const cards = loadCards();
  const card = cleanCard(req.body || {});
  if (!card.name && !card.company) return res.status(400).json({ error: 'name or company required' });
  cards.push(card);
  saveCards(cards);
  res.status(201).json(card);
});

app.put('/api/cards/:id', (req, res) => {
  const cards = loadCards();
  const i = cards.findIndex(c => c.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'not found' });
  cards[i] = cleanCard(Object.assign({}, cards[i], req.body, { id: req.params.id, createdAt: cards[i].createdAt }));
  saveCards(cards);
  res.json(cards[i]);
});

app.delete('/api/cards/:id', (req, res) => {
  const cards = loadCards().filter(c => c.id !== req.params.id);
  saveCards(cards);
  res.json({ ok: true });
});

/* Replace the whole collection (client restores from localStorage after
   a server restart wiped the disk). */
app.post('/api/cards/restore', (req, res) => {
  const incoming = Array.isArray(req.body && req.body.cards) ? req.body.cards : [];
  const cleaned = incoming.map(cleanCard);
  saveCards(cleaned);
  res.json({ ok: true, count: cleaned.length });
});

/* --------------------------- photo upload -------------------------- */
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, PHOTO_DIR),
    filename: (req, file, cb) => cb(null, newId() + path.extname(file.originalname || '.jpg').toLowerCase()),
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});
app.post('/api/photos', upload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no image' });
  res.json({ url: '/photos/' + req.file.filename });
});

/* --------------------------- scan (AI) ----------------------------- */
const GEMINI_MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
async function geminiScan(imageBase64, mime) {
  for (const model of GEMINI_MODELS) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: 'Read this business card photo. Reply with ONLY a JSON object, no other text, with these keys: name, title, company, phone, email, website, address. Use empty strings for anything not visible.' },
                { inline_data: { mime_type: mime || 'image/jpeg', data: imageBase64 } },
              ],
            }],
            generationConfig: { temperature: 0 },
          }),
          signal: AbortSignal.timeout(60000),
        });
      if (!r.ok) continue;
      const j = await r.json();
      const text = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts || [])
        .map(p => p.text || '').join('');
      const m = text.match(/\{[\s\S]*\}/);
      if (!m) continue;
      const fields = JSON.parse(m[0]);
      return { name: fields.name || '', title: fields.title || '', company: fields.company || '', phone: fields.phone || '', email: fields.email || '', website: fields.website || '', address: fields.address || '' };
    } catch (e) { /* try next model */ }
  }
  return null;
}
app.post('/api/scan', upload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no image' });
  const url = '/photos/' + req.file.filename;
  if (!GEMINI_KEY) return res.json({ url, aiAvailable: false, fields: null });
  const b64 = fs.readFileSync(req.file.path).toString('base64');
  const fields = await geminiScan(b64, req.file.mimetype);
  res.json({ url, aiAvailable: true, fields });
});

/* --------------------------- vCard / CSV --------------------------- */
function vcard(c) {
  const esc = v => String(v || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + esc(c.name || c.company)];
  if (c.name) lines.push('N:' + esc(c.name));
  if (c.company) lines.push('ORG:' + esc(c.company));
  if (c.title) lines.push('TITLE:' + esc(c.title));
  if (c.phone) lines.push('TEL;TYPE=CELL:' + esc(c.phone));
  if (c.email) lines.push('EMAIL:' + esc(c.email));
  if (c.website) lines.push('URL:' + esc(c.website));
  if (c.address) lines.push('ADR:;;' + esc(c.address) + ';;;;');
  if (c.notes) lines.push('NOTE:' + esc(c.notes));
  lines.push('END:VCARD');
  return lines.join('\r\n');
}
app.get('/api/cards/:id/vcf', (req, res) => {
  const card = loadCards().find(c => c.id === req.params.id);
  if (!card) return res.status(404).send('not found');
  res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${(card.name || 'card').replace(/[^a-z0-9]+/gi, '-')}.vcf"`);
  res.send(vcard(card));
});
app.get('/api/export/vcf', (req, res) => {
  res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="business-cards.vcf"');
  res.send(loadCards().map(vcard).join('\r\n'));
});
app.get('/api/export/csv', (req, res) => {
  const head = ['name', 'title', 'company', 'phone', 'email', 'website', 'address', 'tags', 'notes', 'metWhere', 'metWhen', 'favorite'];
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = loadCards().map(c => [
    c.name, c.title, c.company, c.phone, c.email, c.website, c.address,
    c.tags.join('; '), c.notes, c.metWhere, c.metWhen, c.favorite ? 'yes' : 'no',
  ].map(q).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="business-cards.csv"');
  res.send(head.join(',') + '\n' + rows.join('\n'));
});

app.get('/api/health', (req, res) => res.json({ ok: true, cards: loadCards().length }));

app.listen(PORT, () => console.log('Business Card Storage listening on ' + PORT));
