# Schola

The marketing workspace for two sister schools, **BGA** (British-Georgian Academy) and **BIST** (British International School of Tbilisi). It keeps what the marketing team knows in one place and uses it to plan posts, write and design them, and brief the production team.

## What is in it

| Module | What it does |
| --- | --- |
| **Overview** | Today at a glance: upcoming events, the posting rhythm, the share of video, what needs attention. |
| **Knowledge Base** | Events with their purpose, notes and media, read from each school's Google Drive folder. Real published posts and the voice learned from them. The brand kit. Mark the events to highlight on social media. |
| **Brain** | The team's own instructions (tone, platforms, hashtags, safeguarding…), editable in plain language and read before every task. Includes a chat with the brain. |
| **Post Ideas** | Claude plans and schedules post ideas around the events. Highlighted events get a teaser, day-of coverage and a recap; video is always the first choice. Calendar and list views, drag to reschedule. |
| **Post Generator** | Turns an idea (or a blank brief) into a post: a caption per platform for Instagram, Facebook and LinkedIn, and a visual. Copy only, or copy and visual. Static, carousel, reel and story formats, each with its own editable playbook. |
| **Brief Generator** | Production briefs for the video team. Gemini watches the selected footage and logs it with timecodes; Claude writes the brief from that log, the event and the team's wishes. |
| **History** | Everything made and changed, who did it and when, plus a gallery of generated work. |
| **Settings** | School profiles, brandbooks, logos and fonts; the Drive connection; API keys and which model does which job; team accounts. |

### Which engine does what

| Job | Engine (default) |
| --- | --- |
| Knowledge, planning, visual design, briefs, chat, reading brandbooks and photos | Claude (`claude-opus-5-5`) |
| Copywriting | Gemini (`gemini-4-hydrogen`), switchable to Claude |
| Watching video footage | Gemini |
| Post visuals | Claude designs a layout from your real photos, logo and fonts; the browser exports it as a pixel-exact PNG and the text stays editable. Gemini image generation is available as an alternative engine. |

Every assignment can be changed in **Settings → AI models**. The model lists are read live from your keys.

## Run it locally

Requires Node 22 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000. The first visit asks you to create the admin account. Then:

1. **Settings → AI models**: paste an Anthropic API key and a Gemini API key.
2. **Settings → Knowledge sources**: connect Google Drive (steps are on the page) and paste each school's events folder link.
3. **Settings → Schools and brand**: fill in the profiles, upload logos and the brandbook, and let Claude read it.
4. **Knowledge Base**: sync, then mark the events to highlight.
5. **Post Ideas**: plan with the brain.

Everything the app stores (SQLite database, uploads, caches) lives in `DATA_DIR`, `./data` by default.

### How the Drive folder is read

```
BGA Events/
├─ 2026-12-21 Winter Concert/
│  ├─ Event brief      (Google Doc, .txt, .md or .docx)
│  ├─ Photos/
│  └─ Videos/
└─ 2027-01-09 Basketball Finals/
```

Each sub-folder is an event. A date in the folder name is picked up. Documents inside become the event's notes; photos and videos anywhere inside become its media. Folders named after a year, term or month are treated as groupings. Drive is checked on a timer (30 minutes by default) and on demand. Fields edited by hand in the app are never overwritten by a later sync.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATA_DIR` | Folder for the database, uploads and caches. Use a persistent volume in production. |
| `APP_SECRET` | Encrypts API keys saved in Settings. Any long random string. |
| `SETUP_CODE` | Optional. Required to create the first admin account when set. |
| `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON` | Optional fallbacks for keys normally entered in Settings. |
| `PORT` | Port to listen on (default 3000). |

## Deploy

The repository ships a `Dockerfile` and a `railway.json`.

On Railway: create a service from this repository, attach a **volume mounted at `/data`**, and set `APP_SECRET` and `SETUP_CODE`. The image sets `DATA_DIR=/data`. Open the generated domain and create the admin account with the setup code.

With plain Docker:

```bash
docker build -t schola .
docker run -p 3000:3000 -v schola-data:/data -e APP_SECRET=change-me schola
```

## Project layout

```
src/app/(app)/…          pages, one folder per module
src/app/api/[...path]    single entry point for the API
src/components/          interface components
src/server/              server code
  api/                   endpoints, grouped by module
  ai/                    Claude and Gemini clients, the knowledge context, and each AI task
  sync.ts, drive.ts      Google Drive reading
  pipeline.ts            background jobs: generation, planning, analysis
  db.ts, seed.ts         SQLite schema and first-run content
scripts/build-fonts.mjs  copies the brand fonts into /public (runs with dev and build)
scripts/dev/             stand-ins for Claude, Gemini and Drive, for development without keys
```

### Developing without API keys

`scripts/dev` contains simulated versions of the three external services, with a pretend Drive full of sample events. They return canned output so every screen and flow can be exercised offline.

```bash
npm run fixtures            # build the sample Drive in scripts/dev/fixtures
npm run mock                # start the simulated services on port 4010

SCHOLA_ANTHROPIC_BASE_URL=http://127.0.0.1:4010 \
SCHOLA_GEMINI_BASE_URL=http://127.0.0.1:4010/gemini \
SCHOLA_DRIVE_API_BASE=http://127.0.0.1:4010/gdrive \
SCHOLA_GOOGLE_TOKEN_URL=http://127.0.0.1:4010/gtoken \
DATA_DIR=./data-dev npm run dev
```

In that mode any text works as an API key, and the Drive folder ids are `mock-drive-root-bga` and `mock-drive-root-bist`. None of this is used in production: without those four variables the app talks to the real services.

## Security notes

- Accounts use scrypt-hashed passwords and HTTP-only session cookies. Admins manage keys, models, sources and the team; members use everything else.
- API keys are encrypted at rest (AES-256-GCM) and are never sent back to the browser.
- Generated visuals are rendered in a sandboxed frame that cannot run scripts, and are sanitised on the server before they are stored.
- The Drive connection is read-only.
