# TempoBlock — Voice Time-Block Planner (PWA Prototype)

Offline-first PWA prototype for voice-driven to-do capture, unscheduled backlog + Auto Allot scheduling, manual per-day slot logging, stop-time remaining-effort tracking, and month-end analytics with Google Sheets sync.

## Features
- **Installable Offline PWA:** Works on Android Chrome (`Add to Home screen` / `Install app`) across any network and keeps updating automatically whenever you push changes to GitHub.
- **Unscheduled Backlog + 2 Scheduling Paths:**
  - Newly added tasks land in the **Unscheduled Backlog** with full details (`Initial`, `Worked`, `Remaining`, `Dynamic Total`, `Priority`).
  - **Path 1 (`Auto Allot`):** Allots all active tasks only across coming-week days that have availability slots entered (using global `Split` or `Whole` mode in Settings).
  - **Path 2 (Manual Slot Logging):** Every day's availability slot has a task dropdown + `Worked (m)` + `Remaining (m)` inputs so you can record any task you actually did in that slot without following the auto-allotment.
- **Daily Availability vs. Worked Tracking:** Every `workLogs` row records the date, worked duration, and preset daily availability (`dayAvailableMins` & `dayWorkedTotalMins`).
- **One-Link Monthly Google Sheets Sync:** Paste one Google Sheet link in Reports; TempoBlock's [Apps Script bridge](docs/google-apps-script.gs) automatically creates `<YYYY-MM>_Logs` and `<YYYY-MM>_Report` tabs inside that same spreadsheet each month.

## Local Development & Build
Requires Node.js 20+. Zero `npm install` needed.

```bash
# Run automated tests
npm test

# Build static PWA bundle into dist/
npm run build

# Start local dev server (http://127.0.0.1:4173)
npm start
```

## Free Mobile Hosting & Install (GitHub Pages — 100% Free)
1. Upload/push this folder to a **public** GitHub repository (branch `main`).
2. In GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The included workflow (`.github/workflows/deploy-pages.yml`) automatically runs tests, builds `dist/`, and publishes your HTTPS URL (`https://<username>.github.io/<repo>/`).
4. Open that URL in **Chrome on Android** (any Wi-Fi or mobile data) → tap **⋮ → Install app** (or **Add to Home screen**).
5. Whenever you push code changes to `main`, GitHub Pages redeploys automatically and your phone picks up the update on next launch without losing local data.
