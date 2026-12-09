# Business Card Storage

Scan a business card, save it, find it in seconds. Green and gold.

## Features
- **Scan a card** — snap the front (and back). With `GEMINI_API_KEY` set, AI reads name, title, company, phone, email, website and address for you to check before saving; without a key, type the details in with the photo beside them.
- **Add by typing** — name, title, company, phone, email, website, address, tags, notes, where/when you met.
- **Find fast** — search, tag filters, favorites view, A–Z / newest sorting.
- **Card detail** — tap-to-call, tap-to-email, website and maps links, Share, `.vcf` download, Delete, Favorite, Edit.
- **Export** — all cards as one `.vcf` (imports into phone Contacts) or CSV.

## Run locally
```
npm install
npm start        # listens on $PORT or 3000
```

## Deploy on Railway (Abel's hands — accounts and payment are his)
1. GitHub: create a repo named `business-card-app`, upload everything in this folder **except `node_modules` and `data/`**.
2. Railway: log in with GitHub → **+ New → Project → Deploy from GitHub repo** → pick `business-card-app`.
3. Service → **Settings → Networking → Generate Domain** — that's the live URL.
4. Optional: service → **Variables** → add `GEMINI_API_KEY` to turn on AI card reading.
5. Railway auto-redeploys on every push to the repo.

## Storage note
Cards live in `data/cards.json` and photos in `data/photos/` on the server, and the browser keeps a full backup copy in localStorage that restores itself to the server if the server disk ever resets. Railway's disk is ephemeral — for permanent storage, attach a Railway volume to `/app/data`.
