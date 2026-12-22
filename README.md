# Schola

The marketing workspace for two sister schools, **BGA** (British-Georgian Academy) and **BIST** (British International School of Tbilisi). It keeps what the marketing team knows in one place and uses it to plan posts, write and design them, and brief the production team.

## What is in it

| Module | What it does |
| --- | --- |
| **Overview** | Today at a glance: upcoming events, the posting rhythm, the share of video, what needs attention. |
| **Knowledge Base** | Events with their purpose, notes, photos and videos. Add an event here and drop in its media: large videos upload in pieces. Each event is copied into its own Google Drive folder. The brand kit. Mark the events to highlight on social media. |
| **Brain** | The team's own instructions (tone, platforms, hashtags, safeguarding…), editable in plain language and read before every task. Post examples: up to 20 real posts per school, as screenshots or pasted text, from which the brain learns a style guide (copywriting techniques, emoji, hashtags). A chat with the brain. |
| **Post Ideas** | Claude plans and schedules post ideas around the events. Highlighted events get a teaser, day-of coverage and a recap; video is always the first choice. Calendar and list views, drag to reschedule. |
| **Post Generator** | Turns an idea (or a blank brief) into a post: a caption per platform for Instagram, Facebook and LinkedIn, and a visual. English, Georgian or both. Copy only, or copy and visual. Static, carousel, reel and story formats, each with its own editable playbook. Visuals are always built on the event's own photos. |
| **Brief Generator** | Production briefs for the video team. Gemini watches the selected footage and logs it with timecodes; Claude writes the brief from that log, the event and the team's wishes. |
| **History** | Everything made and changed, who did it and when, plus a gallery of generated work. |
| **Settings** | School profiles and facts, brandbooks, logos, patterns and fonts; the Drive connection; API keys and which model does which job; team accounts; a reset for clearing test data. |

### Which engine does what

| Job | Engine (default) |
| --- | --- |
| Knowledge, planning, visual design, briefs, chat, reading brandbooks and photos | Claude (`claude-opus-5-5`) |
| Copywriting | Gemini (`gemini-4-hydrogen`), switchable to Claude. If only one of the two is connected, that one writes. |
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
2. **Settings → Schools and brand**: fill in the profiles, upload logos and the brandbook.
3. **Brain → Post examples**: add screenshots or the text of real posts, then let the brain learn the style.
4. **Knowledge Base → Add event**: describe the event and drop in its photos and videos. Mark the ones to highlight.
5. **Post Ideas**: plan with the brain.
6. Optional, **Settings → Google Drive**: connect Drive so every event and upload is copied there.

Everything the app stores (SQLite database, uploads, caches) lives in `DATA_DIR`, `./data` by default.

### Google Drive

Events are made in the platform and copied to Drive, one folder per event:

```
BGA events/
├─ 2026-12-21 Winter Concert/
│  ├─ Event brief      (Google Doc, written by the platform)
│  ├─ Photos/
│  └─ Videos/
└─ 2027-01-09 Basketball Finals/
```

There are two ways to connect, both under **Settings → Google Drive**:

- **Google account.** Sign in once with Google. Works with an ordinary Drive, including a personal Gmail. The platform asks only for access to the files it creates (`drive.file`) and keeps its own folder per school. Needs an OAuth client from Google Cloud; the page shows the redirect address to register.
- **Service account.** For a folder in a **shared drive**, with the service account added as Content manager. Google does not let a service account store files in an ordinary My Drive folder. In this mode, event folders and files that someone adds directly in Drive are also brought into the platform on the next sync (sub-folders named like "Photos" or "Videos" belong to their event; folders named after a year, term or month are groupings).

Deleting an event made in the platform moves its Drive folder to Drive's bin. Photos uploaded for a school without an event (for a post that is not about one event) go to a `Photo library` folder next to the event folders.

### Photos for a post

A post's visual is always built on real photos. In the Post Generator, **Choose photos** (on the post, or in the new-post dialog) offers three ways to supply them: upload from the computer, pick from Google Drive, or choose among the photos already in the workspace. Uploaded and picked photos are added to the post's event (or the school's photo library) and copied to Drive like any other upload.

**Picking from Google Drive** uses Google's own picker. Each person signs in with their own Google account the first time and sees their own Drive and shared drives; the platform is granted access only to the files they pick, downloads them once with that person's short-lived token, and does not keep the token. To switch it on, in the Google Cloud project of the sign-in client: enable the **Google Picker API**, create an **API key** restricted to the site's address and to the Picker API, and add the site's address to the client's **Authorised JavaScript origins**. Then paste the key under **Settings → Google Drive → Pick photos from Google Drive**. The sign-in client must be saved (it is the one used for the Google account connection); the Drive connection itself can be either kind.

### How visuals are designed

Visuals are drawn from layouts that follow the schools' own post patterns: brand colour behind the text, heavy capitals with the key phrase on a white or light bar running off the edge, dates and places on white chips, portraits in circles and the school's symbol as a faint watermark. There are eighteen: announcement (events, webinars, open days), speaker card, spotlight (#ACCEPTED and awards), photo story, feature, list, statement, greeting, closing, split, collage, quote, save-the-date, poster, steps, counter, ribbon and podium. Claude chooses the layout for each slide and fills it in (the words, the photo and how it is cropped, the chips); the layout itself, the type and the colours are fixed, so every visual stays on brand. The colours, logo and watermark come from the school's brand kit in Settings.

- **Looks.** Every layout is drawn in one of three colour tones (the brand colour, a light tint, a deep shade) with photos cropped into circles, arches, leaves or rounded squares. Each new design takes the next look in the rotation, so posts in a row differ; **New look** on a post switches to the next one without a new design. Claude is told which layouts the school used most recently, so it varies them where another fits as well.

- **Every size from one design.** The same visual is drawn for the Instagram and Facebook feed (4:5), stories and reel covers (9:16), square (1:1) and link posts (1.91:1). Changing the size on a post redraws it at once, without a new design, and **All sizes, as a ZIP** downloads all four. Stories keep their text inside the band the app leaves free.
- **Editing.** **Edit text** lets you retype any line on the visual; the layout is drawn again, so the text keeps fitting, and every size gets the change. A line break typed into a headline line splits it.
- **Type.** Georgian is set in FiraGO capitals (its Mtavruli forms, through the OpenType `case` feature), as on the schools' posts; English uses Montserrat. Sizes are measured on the server from the same font files (`fontkit`), because the frame that shows a visual runs no scripts. The FiraGO files are the official ones (OFL), kept in `vendor/fonts/firago`.
- **Built-in rules.** The cover works on its own in the feed and on the 3:4 profile grid; one idea per slide; a swipe cue on every carousel slide but the last; text only on solid colour (contrast at least 4.5:1); nothing smaller than 26 px; important content kept clear of the grid crop and of the stories interface. The format playbooks in the Post Generator carry the same rules and can be edited.

**One event, one post.** The planner gives each event exactly one idea in one format (a reel, a static post or a carousel) and does not plan teasers, recaps or separate stories for it. Carousels are only for events switched to **Sponsored** on the event page (promoted with paid reach); other events get a reel or a static post.

### Events fetched from calendars and newsletters

Events that already live somewhere else are fetched by the platform itself, per school, under **Settings → Calendars**. Each place is added once:

- **Calendar link.** The address of a web page that shows the calendar (the school website's calendar page is enough: the embedded Google Calendar is found by itself), a Google Calendar's *Secret address in iCal format* (Calendar settings → Integrate calendar; this is the way for a calendar only the team can see), or any public calendar address or Google Calendar ID. No Google connection is needed.
- **Google Calendar.** A calendar chosen by name from the connected Google account, including ones it can only read.
- **Newsletter or page.** The page where newsletters are published, one newsletter (PDF), or a page that lists upcoming events. Claude reads the list of upcoming events from the newest newsletter; a new one is read when it appears.

Calendars are read every half hour, newsletter pages every six hours. Entries that repeat every day or week (meetings, clubs) are left out unless asked for.

School calendars are kept for the people who run the school, so what comes in is tidied first: a break entered once per day becomes one event with a date range, a date entered once per programme becomes one event for all of them, a timetable system's morning and afternoon "holiday" markers become a day off, and meeting links and dial-in codes are dropped from descriptions. With Claude connected, the brain then sorts the new entries: what only staff need (duty rotas, report deadlines) is left out and can be brought in from the source's menu, each event gets a type, and the few that deserve a campaign are suggested for highlighting. Fields edited in the platform are kept, an event deleted in the platform stays deleted (it can be brought back from the source's menu), and an event that someone has worked on is never removed when the calendar drops it. A newsletter file or a screenshot of a calendar can also be read once by hand: **Knowledge Base → Add event → Read events from a file**.

### Events put into Google Calendar

Events made in the platform can also be put into a Google Calendar, one calendar per school, chosen under **Settings → Calendars**. The entry carries the event's name, date, time, location and purpose and a link back to the event. Change the event and its entry follows; delete the event and the entry is removed. Events get an all-day entry unless their time reads like `18:30–20:00`. Events imported from a Drive folder and events without a date are left out.

It uses the same Google connection as Drive, so enable the **Google Calendar API** in the same Google Cloud project:

- **Google account.** The sign-in also asks to add events to calendars and to list them, so a calendar is picked by name. Calendar access is a "sensitive" permission for Google: an app set to *Internal* (Google Workspace) needs nothing more, an *External* app shows a "not verified" page that has to be clicked through.
- **Service account.** Share the calendar with the service account's address ("Make changes to events") and paste the calendar ID.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATA_DIR` | Folder for the database, uploads and caches. Use a persistent volume in production. |
| `APP_SECRET` | Encrypts API keys saved in Settings. Any long random string. |
| `SETUP_CODE` | Optional. Required to create the first admin account when set. |
| `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON` | Optional fallbacks for keys normally entered in Settings. |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | Optional fallback for the Google sign-in client normally entered in Settings. |
| `GOOGLE_PICKER_API_KEY` | Optional fallback for the Google Picker API key normally entered in Settings. |
| `ADMIN_API_TOKEN` | Optional, 32 characters or more. Lets a script call the API as an admin with `Authorization: Bearer …`, for one-off maintenance. When you are done, call `POST /api/maintenance/close` with it (the token stops working at once) and unset the variable. |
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
  drive.ts               Google Drive: reading, writing, sign-in
  mirror.ts, sync.ts     copying events to Drive, and bringing Drive folders in
  calendar.ts            putting events into Google Calendar
  feeds.ts, ics.ts       fetching events from calendars and newsletters; reading calendar data
  tidy.ts                merging calendar entries that are really one event
  remote.ts              reading a pasted web address safely
  uploads.ts, reset.ts   uploads in pieces; clearing data with a safety copy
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
SCHOLA_GCAL_PUBLIC_BASE=http://127.0.0.1:4010/gcal \
SCHOLA_ALLOW_LOCAL_FETCH=1 \
DATA_DIR=./data-dev npm run dev
```

In that mode any text works as an API key, and the Drive folder ids are `mock-drive-root-bga` and `mock-drive-root-bist`. The stand-ins also serve a pretend school calendar (`http://127.0.0.1:4010/site/calendar`) and a newsletter page (`http://127.0.0.1:4010/site/newsletter`) to fetch events from. None of this is used in production: without those variables the app talks to the real services, and refuses to read addresses inside a private network.

## Security notes

- Accounts use scrypt-hashed passwords and HTTP-only session cookies. Admins manage keys, models, sources and the team; members use everything else.
- API keys are encrypted at rest (AES-256-GCM) and are never sent back to the browser.
- Generated visuals are rendered in a sandboxed frame that cannot run scripts, and are sanitised on the server before they are stored.
- A connected Google account can reach only the Drive files and folders the platform created itself, and can add events to that account's calendars. A service account can reach only the folders and calendars shared with it.
