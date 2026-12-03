# Sairam Jewelers

Full-stack application for the Sairam Jewelers store + certificate lab system.

## Project structure

```
jewel/
├── backend/          ← Node.js + Express server + PostgreSQL API
│   ├── server.js     ← main entry point
│   ├── src/          ← lab API: routes, services, pdf, auth, db
│   ├── tests/        ← unit tests (description, IDs) + e2e suite
│   ├── data/         ← SQLite DB (sairam.db) + file uploads (gitignored)
│   ├── package.json
│   ├── .env          ← NEONDB_URL and other secrets (gitignored)
│   ├── config.json   ← store config: ports, gold rates, admins (gitignored)
│   └── config.example.json
│
├── frontend/         ← Static HTML / CSS / JS (served by the backend)
│   ├── public/
│   │   ├── css/      ← base.css, dashboard.css, lab.css, …
│   │   ├── js/       ← dashboard.js, lab/*, theme-init.js, …
│   │   └── img/
│   └── views/
│       ├── index.html      ← sign-in page
│       └── dashboard.html  ← main app (store + certificate lab)
│
├── .gitignore
└── README.md
```

## How to run

### 1. Install dependencies (once)
```bash
cd backend
npm install
```

### 2. Set up the database (once)
```bash
cd backend
npm run migrate
```

### 3. Start the server
```bash
cd backend
npm start
```
Opens at **http://localhost:3000**

### Development mode (auto-restart on changes)
```bash
cd backend
npm run dev
```

## Other commands (run from `backend/`)

| Command | What it does |
|---|---|
| `npm run migrate` | Create Neon tables + seed lab, admin, lookups |
| `npm test` | Unit tests (ID formats, description builder) |
| `npm run test:e2e` | End-to-end tests (server must be running) |
| `node src/reset-data.js --yes` | Clear test data, keep users & settings |

## Sign in
Go to `http://localhost:3000` and log in with your admin email + password (from `backend/config.json`).

The dashboard includes both the **Store** (Reception, Showcase CMS, Inventory…) and the **Certificate Lab** in the sidebar.
