# PresetHub

A marketplace for Lightroom presets and shayari. It has a Node.js (Express) API, a MongoDB database, a static frontend, and a Telegram bot.

## Run it locally

```bash
npm install                            # also installs the backend's production dependencies
cp backend/.env.example backend/.env   # then fill in MONGODB_URI and JWT_SECRET (the file explains each variable)
npm start                              # runs backend/server.js, which serves the site and the API
```

For auto-restart while developing, install the backend's dev dependencies once with `npm --prefix backend install`, then run `npm run dev`.

## Tests and checks

```bash
npm test                # the backend self-tests; no database or network needed
npm run security:check  # static security checks
npm run preflight       # required files and core dependencies are present
```

## Deploy

`render.yaml` is a Render blueprint. For other hosts, see [docs/DEPLOYMENT-NEUTRAL.md](docs/DEPLOYMENT-NEUTRAL.md). Put the values from `backend/.env.example` into the host's environment settings. Never commit `backend/.env`.

## Documentation

The docs and their status are listed in [docs/README.md](docs/README.md). The file map is in [docs/PROJECT-STRUCTURE.md](docs/PROJECT-STRUCTURE.md). To report a security issue, follow [SECURITY.md](SECURITY.md).
