# Synthetic dashboard data

Look at the weekly pace chart (and any provider card) without touching real data.

```bash
npx vite --config scripts/dev-seed/vite.config.mjs
# open http://127.0.0.1:5199/seed?go=1
```

- `seed-data.mjs` generates the `localStorage` content, relative to the current time. Edit the readings there to try another case.
- `vite.config.mjs` serves `/seed` and keeps the app offline (the shared API points at a dead address). Without that, a dev server finds a real kairos backend on `localhost:8888` and shows its data.
- Visiting `/seed` replaces the `localStorage` of `127.0.0.1:5199` only.
