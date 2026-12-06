# Deploying Cosmic Frontier

## Why Netlify didn't work

Netlify only serves static files. Cosmic Frontier is a **client + server** app:
the Node server (in `/server`) is what delivers `index.html` to the browser and
runs the WebSocket that lets players see each other. Without that server
running somewhere, there is no page to load and no multiplayer.

You need a host that runs Node.js *and* supports persistent WebSocket
connections. Render (what we're using here), Fly.io and Railway all do.

---

## Deploying to Render (~5 minutes)

### 1. Put the code on GitHub

If you already have the project in a GitHub repo, skip to step 2.

If not, the fastest way:

1. Go to <https://github.com/new>, create a new **public** repo called
   `cosmic-frontier` (or any name). Do not add a README/.gitignore — leave it empty.
2. On that fresh repo page, you'll see a URL like
   `https://github.com/<you>/cosmic-frontier.git`.
3. In a terminal, from the unzipped `cosmic-survival/` folder:

   ```bash
   git init
   git add .
   git commit -m "initial commit"
   git branch -M main
   git remote add origin https://github.com/<you>/cosmic-frontier.git
   git push -u origin main
   ```

   If you don't have git locally, you can also drag-and-drop the files
   into the empty GitHub repo via the web UI ("uploading an existing file").

### 2. Create a Render Blueprint

1. Sign up (free) at <https://render.com>.
2. Dashboard → **New +** → **Blueprint**.
3. Connect your GitHub account, pick the `cosmic-frontier` repo.
4. Render finds the `render.yaml` at the root and shows a single web service
   called `cosmic-frontier`. Click **Apply**.
5. First deploy takes ~2-3 minutes. When it's live, Render gives you a URL
   like `https://cosmic-frontier-xxxx.onrender.com`.

That URL is your game. Share it with friends — they all join the same galaxy.

### 3. Updating the game

Push to GitHub, Render auto-redeploys. That's the whole loop.

---

## Important free-tier gotchas

Render's free tier is generous but has two caveats worth knowing:

- **Spin-down after 15 min of inactivity.** The first visitor after a quiet
  period waits ~30 seconds for the server to wake up. After that it's
  instant for everyone.
- **Ephemeral filesystem.** Player saves (`/saves/*.json`) and the galaxy
  state persist across redeploys *within* a single running instance, but
  are wiped whenever the free instance spins down. The galaxy is
  deterministic (same seed = same galaxy) so systems look identical after
  a wipe, but player credits / cargo / discovered systems reset.

Both are fixed by upgrading to the **Starter plan** ($7/month):

1. In the Render dashboard, open your service → **Settings** → change plan.
2. Uncomment the `disk:` block at the bottom of `render.yaml` and push —
   that mounts a 1 GB persistent volume at the `saves/` path.

---

## Alternative: Fly.io

Equally good for WebSocket games, deploys worldwide. If you want this
instead, say so and I'll add a `fly.toml` + `Dockerfile`.

## Alternative: Hybrid (Netlify client + Render server)

Keep the Netlify URL you like, move only the server to Render. Say the word
and I'll split the client out so you can drop it on Netlify and point it at
your Render WebSocket URL.
