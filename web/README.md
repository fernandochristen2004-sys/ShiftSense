# ShiftSense dashboard

The Next.js 16 + Tailwind v4 dashboard for ShiftSense. See the
[main README](../README.md) for what it does, the architecture and how to run
the whole app.

```bash
npm ci          # exact versions from package-lock.json
npm run dev     # http://localhost:3000, forwards /api to http://127.0.0.1:8000
npm run lint
npx tsc --noEmit
npm run build
```

Set `SHIFTSENSE_API_URL` when the API runs somewhere else (Vercel uses this).
`Dockerfile` builds the production dashboard for `docker compose up --build`.

- `app/`: pages and components (`dashboard.tsx` holds the schedule screen)
- `lib/api.ts`: the typed API client
- `lib/dates.ts`: week and time formatting
