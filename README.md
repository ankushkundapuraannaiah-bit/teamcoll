# Teamwork

A minimal, browser-based workspace for distributed teams built with plain **HTML**, **CSS**, and **JavaScript**, using **Supabase** for live multi-device sync and file storage.

## Features

- **User ID Sign-In & Member Directory:** Create a new user with an auto-generated or custom User ID (`USR-xxxx`), sign in from any device, or add existing members by their User ID.
- **Live Messages:** Single-stream team messaging synced across devices.
- **Shared Files:** Upload, preview (images, PDFs, audio, video, text), download, and delete files stored in Supabase Storage (`team-files` bucket) with local browser fallback.
- **Tasks Checklist:** Add tasks, check/uncheck completed items, and delete tasks.
- **Shared Notes:** Create, edit, and delete team notes with automatic saving and cloud sync.
- **Shareable Invite URL:** Copy an invite link (`#connect=...`) so teammates automatically connect to the same cloud workspace.

## Project Structure

- `index.html` — Application shell and views (`Messages`, `Files`, `Tasks`, `Notes`, `Members`)
- `styles.css` — Styling (`#512EAB`, `#EFEDFF`, `#DCF1F0`, `#FFFFFF`, `#F8F8F8`)
- `js/supabase-config.js` — Supabase project URL, publishable key, and storage bucket config
- `js/supabase-storage.js` — Supabase Storage REST API client
- `js/supabase-live.js` — Supabase PostgREST + Realtime WebSocket sync client
- `js/store.js` — Workspace state and per-tab session management
- `js/components/chat.js` — Messages component
- `js/components/files.js` — File sharing and Cloud Settings modal
- `js/components/workspace.js` — Tasks checklist and Notes editor
- `js/app.js` — Login, navigation, member management, and live sync controller
- `vercel.json` — Static hosting configuration for Vercel

## Running Locally

Open `index.html` directly or serve the folder over HTTP:

```bash
python -m http.server 5500 --bind 127.0.0.1
```

Then open `http://127.0.0.1:5500`.

## Deployment

Configured for static deployment on **Vercel** via `vercel.json`.
