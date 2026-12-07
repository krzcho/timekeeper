# TimeKeeper — Offline-First Client Timesheet PWA

An offline-first Progressive Web App (PWA) for **iPhone** and **Desktop browsers** inspired by **Epiforge Grindstone**, with **\$0 hosting fees** (GitHub Pages) and **\$0 multi-device sync** (private GitHub Gist).

## Key Features (Grindstone-Inspired)

- **Exclusive Stopwatch & Quick Switch (`Ctrl+K` / `Cmd+K`)**: Starting any Work Item automatically stops the currently running one. Type to filter existing Work Items or press Enter to create and start a new one on the fly.
- **iPhone-Safe Live Timers**: Active timers store `startTime` timestamps in IndexedDB rather than relying on background JS ticks — locking your iPhone, switching apps, or entering Airplane Mode preserves exact elapsed time to the second.
- **Editable Time Slices & Split Tool**: Every session is stored as a granular Time Slice with start/end timestamps and notes. Edit start/end, use quick duration input (`1h 30m`, `1.5h`, `45m`), log manual entries, or **split** a slice when you forgot to switch tasks.
- **Away / Idle Detection Prompt**: Configurable inactivity threshold (e.g., 15 min) prompts you when returning to keep, discard, or reassign away time to another Work Item.
- **Clients, Rates & Properties**: Color-coded Clients with default hourly rates, per-Work-Item rate overrides, billable/non-billable flags, project labels, tags, and estimate progress bars.
- **Timesheet Reports & Exports**: Filter by date presets (`Today`, `This Week`, `Last Week`, `This Month`, `Last Month`, `Custom`), Client, and Billable status. Includes a daily SVG bar chart, client breakdown, **Excel-ready CSV exports** (Summary & Detailed), and a **Print / Save-as-PDF** invoice view.
- **Epiforge Grindstone CSV Importer**: Migrate existing Time Slices from Grindstone CSV exports directly in **Settings**, with automatic Client/Work Item creation and duplicate skipping.
- **Zero-Fee Multi-Device Sync (Private GitHub Gist)**: Deterministic Last-Write-Wins (LWW) per-record merge with deletion tombstones keeps iPhone and Desktop browsers in sync cleanly — even after offline edits on both devices.

---

## Run Locally (Zero Dependencies)

Requires Node.js 18+ (no `npm install` needed):

```bash
npm start
# Opens at http://127.0.0.1:4173
```

Run automated tests:

```bash
npm test
```

---

## Host for \$0 on GitHub Pages (Required for iPhone Offline Install)

iOS Safari requires HTTPS to install a PWA with Service Worker offline caching.

1. Create a new GitHub repository (public or private on GitHub Pro; public repos get free GitHub Pages — your timesheet data is **never** stored in the repo, only in your browser's local IndexedDB and your private secret Gist).
2. Push this folder to the `main` branch.
3. In your GitHub repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
4. The included [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) automatically deploys the static PWA to `https://<your-username>.github.io/<repo-name>/` for \$0/month.

---

## Install on iPhone (Offline PWA)

1. Open your deployed HTTPS URL in **Safari** on your iPhone.
2. Tap the **Share** button (square with up arrow).
3. Tap **Add to Home Screen** → **Add**.
4. Launch **TimeKeeper** from your Home Screen. It runs full-screen and works 100% offline.

---

## Sync Between iPhone and Desktop (\$0 Private GitHub Gist)

1. In GitHub, open **Settings → Developer settings → Personal access tokens → Tokens (classic)** and generate a token with only the **`gist`** scope enabled.
2. In TimeKeeper **Settings → Free Multi-Device Sync**, paste your token, leave **Gist ID** blank, and click **Save & Sync Now**. TimeKeeper creates a private (secret) Gist and fills in the Gist ID automatically.
3. Copy that **Gist ID** and enter the same token + Gist ID in TimeKeeper on your iPhone, then tap **Save & Sync Now**.
4. Your token is stored strictly on-device in `localStorage` and is never uploaded to the Gist or included in JSON backups.
