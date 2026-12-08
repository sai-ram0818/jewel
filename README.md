# Sairam Jewelers

Store + certificate lab system.

- `backend/`: a **FastAPI** (Python) API. All data (lab, store, and uploaded photos) lives in Neon Postgres; nothing is stored on the server's disk. To bring over data from the old SQLite file, run `python -m scripts.import_sqlite_to_neon` from `backend/` (dry run first, then `--apply`).
- `frontend/`: a **React** (Vite) app.

## Run locally

Backend (terminal 1):

```bash
cd backend
python -m venv .venv                      # once
.venv\Scripts\activate                    # Windows  (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt           # once
uvicorn app.main:app --reload             # http://localhost:8000  (API docs: /api/docs)
```

`backend/.env` needs `NEONDB_URL=...`. `backend/config.json` holds the seed admins and gold rates.

Frontend (terminal 2):

```bash
cd frontend
npm install        # once
npm run dev        # http://localhost:5173
```

Vite proxies `/api`, `/uploads` and `/lab-uploads` to `localhost:8000`, so open http://localhost:5173 and sign in.

## Deploy

**Backend on Render.** `render.yaml` describes the service: Python, root `backend`, start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. No disk is needed: everything is in Neon. Set these environment variables in the Render dashboard:

- `NEONDB_URL`
- `PUBLIC_BASE_URL`: your Vercel URL, used for QR codes and links on certificates.
- `STORE_CONFIG_JSON`: the contents of `config.json`.

**Frontend on Vercel.** Import the repo with **Root Directory = `frontend`**. Vercel detects Vite, so the build command is `npm run build` and the output folder is `dist`. Before deploying, replace `YOUR-RENDER-SERVICE` in `frontend/vercel.json` with your Render hostname. Vercel then forwards `/api/*` and the upload paths to Render, so the browser sees a single site and sign-in cookies work.
