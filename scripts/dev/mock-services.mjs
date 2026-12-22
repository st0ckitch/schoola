// Stand-ins for the Claude API, the Gemini API and Google Drive, for local development and
// automated tests. They return plausible canned output so every flow can be exercised without
// API keys. This is NOT used in production: the app talks to the real services unless the
// SCHOLA_*_BASE_URL variables point here.
// Usage: node scripts/dev/mock-services.mjs [fixturesDir]
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import sharp from "sharp";

const PORT = Number(process.env.MOCK_PORT || 4010);
const FIXTURES = path.resolve(process.argv[2] || "scripts/dev/fixtures");
const CHUNK_DELAY = Number(process.env.MOCK_DELAY_MS ?? 14);
const LATENCY = Number(process.env.MOCK_LATENCY_MS ?? 700);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash = (text) => crypto.createHash("sha1").update(text).digest("hex");
const pickBy = (seed, list) => list[parseInt(hash(seed).slice(0, 6), 16) % list.length];
const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---- Pretend Drive -------------------------------------------------------------------

const nodes = new Map();
const ROOTS = { BGA: "mock-drive-root-bga", BIST: "mock-drive-root-bist" };
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".mov": "video/quicktime", ".txt": "text/plain", ".gdoc": "application/vnd.google-apps.document" };

function indexDrive() {
  nodes.clear();
  for (const node of written?.values?.() ?? []) nodes.set(node.id, node);
  const walk = (abs, id, name, parent) => {
    const stat = fs.statSync(abs);
    const ext = path.extname(name).toLowerCase();
    const node = { id, name: ext === ".gdoc" ? name.slice(0, -5) : name, abs, parent, dir: stat.isDirectory(), size: stat.size, mime: stat.isDirectory() ? "application/vnd.google-apps.folder" : MIME[ext] ?? "application/octet-stream", modified: stat.mtime.toISOString() };
    nodes.set(id, node);
    if (!node.dir) return;
    for (const child of fs.readdirSync(abs).sort()) {
      if (child.endsWith(".poster.jpg") || child.startsWith(".")) continue;
      walk(path.join(abs, child), `f${hash(path.join(abs, child)).slice(0, 26)}`, child, id);
    }
  };
  for (const [school, id] of Object.entries(ROOTS)) {
    const abs = path.join(FIXTURES, "drive", school);
    if (fs.existsSync(abs)) walk(abs, id, school, null);
  }
}

// Folders and files the app writes (the copy of each event) live in memory and in a temp folder.
const WRITE_DIR = path.join(process.env.MOCK_WRITE_DIR || path.join(FIXTURES, ".."), "drive-out");
fs.mkdirSync(WRITE_DIR, { recursive: true });
const written = new Map();
const sessions = new Map();
// Flip with /control?quota=1 to behave like a service account writing into a My Drive folder.
// calendardenied=1: the calendar is not shared with the connection; calendaroff=1: the Calendar
// API is not enabled; nocalendar=1: the person unticks Calendar on Google's sign-in page.
const control = { quota: false, readonly: false, calendardenied: false, calendaroff: false, nocalendar: false, geminibusy: false };
/** How many times each kind of Claude task was asked for, read at /stats by the tests. */
const stats = { design: 0, plan: 0, copy: 0 };
let lastPrompt = "";
const newId = () => `w${crypto.randomBytes(13).toString("hex")}`;
function addWritten(node) {
  written.set(node.id, node);
  nodes.set(node.id, node);
  return node;
}
function quotaError(res) {
  return json(res, 403, { error: { code: 403, message: "Service Accounts do not have storage quota. Leverage shared drives, or use OAuth delegation instead.", errors: [{ reason: "storageQuotaExceeded" }] } });
}
const usingService = (req) => (req.headers.authorization ?? "").includes("mock-drive-token");

const dims = new Map();
async function driveMeta(node) {
  const meta = { id: node.id, name: node.name, mimeType: node.mime, modifiedTime: node.modified, createdTime: node.modified, webViewLink: node.dir ? `https://drive.google.com/drive/folders/${node.id}` : `https://drive.google.com/file/d/${node.id}/view` };
  if (node.dir) return meta;
  meta.size = String(node.size);
  if (node.mime.startsWith("image/")) {
    if (!dims.has(node.id)) {
      const info = await sharp(node.abs).metadata();
      dims.set(node.id, { width: info.width, height: info.height });
    }
    meta.imageMediaMetadata = dims.get(node.id);
    meta.thumbnailLink = `${ORIGIN}/gdrive/thumb/${node.id}=s220`;
  } else if (node.mime.startsWith("video/")) {
    meta.videoMediaMetadata = { width: 540, height: 960, durationMillis: "6000" };
    if (fs.existsSync(`${node.abs}.poster.jpg`)) meta.thumbnailLink = `${ORIGIN}/gdrive/thumb/${node.id}=s220`;
  }
  return meta;
}

function sendFile(req, res, abs, mime) {
  const stat = fs.statSync(abs);
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    res.writeHead(206, { "Content-Type": mime, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1, "Accept-Ranges": "bytes" });
    return fs.createReadStream(abs, { start, end }).pipe(res);
  }
  res.writeHead(200, { "Content-Type": mime, "Content-Length": stat.size, "Accept-Ranges": "bytes" });
  fs.createReadStream(abs).pipe(res);
}

// ---- Pretend Calendar ----------------------------------------------------------------

const CALENDARS = [
  { id: "marketing.team@example.com", summary: "marketing.team@example.com", primary: true, accessRole: "owner" },
  { id: "c_marketing0001@group.calendar.google.com", summary: "Marketing", accessRole: "writer" },
  { id: "c_bgaevents0001@group.calendar.google.com", summary: "BGA Events", accessRole: "writer" },
  { id: "c_bistevents001@group.calendar.google.com", summary: "BIST Events", accessRole: "owner" },
  { id: "c_holidays00001@group.calendar.google.com", summary: "Holidays in Georgia", accessRole: "reader" },
];
const calendarEntries = new Map();

async function handleCalendar(req, res, p) {
  if (control.calendaroff) {
    return json(res, 403, { error: { code: 403, message: "Google Calendar API has not been used in project 123 before or it is disabled.", errors: [{ reason: "accessNotConfigured" }], status: "PERMISSION_DENIED" } });
  }
  if (control.nocalendar && !usingService(req)) {
    return json(res, 403, { error: { code: 403, message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }], status: "PERMISSION_DENIED" } });
  }
  if (p === "/users/me/calendarList" && req.method === "GET") {
    // A service account's own list is empty: calendars shared with it do not appear by themselves.
    const readable = new URL(req.url, ORIGIN).searchParams.get("minAccessRole") === "reader";
    return json(res, 200, { items: usingService(req) ? [] : CALENDARS.filter((calendar) => readable || calendar.accessRole !== "reader") });
  }
  const match = p.split("?")[0].match(/^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
  if (!match) return json(res, 404, { error: { code: 404, message: "Not Found" } });
  const calendarId = decodeURIComponent(match[1]);
  const calendar = CALENDARS.find((item) => item.id === calendarId);
  if (!calendar) return json(res, 404, { error: { code: 404, message: "Not Found", errors: [{ reason: "notFound" }] } });
  const entryId = match[2] ? decodeURIComponent(match[2]) : null;
  // Reading the events of a calendar works with read access.
  if (!entryId && req.method === "GET") {
    if (control.calendardenied) return json(res, 404, { error: { code: 404, message: "Not Found", errors: [{ reason: "notFound" }] } });
    return json(res, 200, { kind: "calendar#events", summary: calendar.summary, timeZone: "Asia/Tbilisi", items: teamItems(calendarId) });
  }
  if (control.calendardenied || calendar.accessRole === "reader") {
    return json(res, 403, { error: { code: 403, message: "You need to have writer access to this calendar.", errors: [{ reason: "requiredAccessLevel" }] } });
  }
  if (!entryId && req.method === "POST") {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    if (!body.start || !body.end) return json(res, 400, { error: { code: 400, message: "Missing end time." } });
    const id = crypto.randomBytes(13).toString("hex");
    const saved = { ...body, id, calendarId, status: "confirmed", htmlLink: `https://www.google.com/calendar/event?eid=${Buffer.from(`${id} ${calendarId}`).toString("base64url")}`, updated: new Date().toISOString() };
    calendarEntries.set(id, saved);
    return json(res, 200, saved);
  }
  const existing = entryId ? calendarEntries.get(entryId) : null;
  if (!existing || existing.calendarId !== calendarId) return json(res, 404, { error: { code: 404, message: "Not Found", errors: [{ reason: "notFound" }] } });
  if (existing.status === "cancelled") return json(res, 410, { error: { code: 410, message: "Resource has been deleted", errors: [{ reason: "deleted" }] } });
  if (req.method === "PATCH") {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    // Like Google: objects are merged, and a field sent as null is cleared.
    const merge = (target, patch) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete target[key];
        else if (typeof value === "object" && !Array.isArray(value)) target[key] = merge({ ...(target[key] ?? {}) }, value);
        else target[key] = value;
      }
      return target;
    };
    const next = merge(structuredClone(existing), body);
    for (const side of ["start", "end"]) {
      if (next[side]?.date && next[side]?.dateTime) return json(res, 400, { error: { code: 400, message: "Invalid start time." } });
    }
    Object.assign(existing, next, { updated: new Date().toISOString(), revisions: (existing.revisions ?? 0) + 1 });
    for (const key of Object.keys(existing)) if (!(key in next) && !["updated", "revisions"].includes(key)) delete existing[key];
    return json(res, 200, existing);
  }
  if (req.method === "DELETE") {
    existing.status = "cancelled";
    res.writeHead(204);
    return res.end();
  }
  if (req.method === "GET") return json(res, 200, existing);
  return json(res, 405, { error: { code: 405, message: "Method not allowed" } });
}

async function handleDrive(req, res, url) {
  const p = url.pathname.replace(/^\/gdrive/, "");
  if (p.startsWith("/calendar/v3/")) return handleCalendar(req, res, p.replace(/^\/calendar\/v3/, ""));
  const thumb = p.match(/^\/thumb\/([^=]+)=s(\d+)/);
  if (thumb) {
    const node = nodes.get(thumb[1]);
    if (!node) return json(res, 404, { error: { message: "Not found" } });
    const source = node.mime.startsWith("video/") ? `${node.abs}.poster.jpg` : node.abs;
    const buffer = await sharp(source).resize({ width: Number(thumb[2]), height: Number(thumb[2]), fit: "inside" }).jpeg({ quality: 80 }).toBuffer();
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": buffer.length });
    return res.end(buffer);
  }
  if (p === "/drive/v3/about") return json(res, 200, { user: { emailAddress: "marketing.team@example.com", displayName: "Marketing Team" } });

  // ---- writing ----
  if (p === "/drive/v3/files" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    const parent = body.parents?.[0] ?? null;
    if (parent && !nodes.has(parent)) return json(res, 404, { error: { message: `File not found: ${parent}` } });
    if (control.readonly) return json(res, 403, { error: { code: 403, message: "The user does not have sufficient permissions for this file.", errors: [{ reason: "insufficientFilePermissions" }] } });
    const id = newId();
    const abs = path.join(WRITE_DIR, id);
    fs.mkdirSync(abs, { recursive: true });
    const node = addWritten({ id, name: body.name, abs, parent, dir: true, size: 0, mime: "application/vnd.google-apps.folder", modified: new Date().toISOString() });
    return json(res, 200, await driveMeta(node));
  }
  if (p === "/upload/drive/v3/files" && req.method === "POST" && url.searchParams.get("uploadType") === "resumable") {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    if (control.quota && usingService(req)) return quotaError(res);
    const id = newId();
    sessions.set(id, { id, name: body.name, parent: body.parents?.[0] ?? null, mime: req.headers["x-upload-content-type"] ?? "application/octet-stream", total: Number(req.headers["x-upload-content-length"] ?? 0), received: 0, abs: path.join(WRITE_DIR, `${id}${path.extname(body.name)}`) });
    fs.writeFileSync(sessions.get(id).abs, "");
    res.writeHead(200, { Location: `${ORIGIN}/gdrive/upload/session/${id}`, "Content-Length": 0 });
    return res.end();
  }
  const session = p.match(/^\/upload\/session\/([^/]+)$/);
  if (session && req.method === "PUT") {
    const upload = sessions.get(session[1]);
    if (!upload) return json(res, 404, { error: { message: "Upload session not found" } });
    const chunk = await readBody(req);
    fs.appendFileSync(upload.abs, chunk);
    upload.received += chunk.length;
    if (upload.received < upload.total) {
      res.writeHead(308, { Range: `bytes=0-${upload.received - 1}`, "Content-Length": 0 });
      return res.end();
    }
    sessions.delete(upload.id);
    const node = addWritten({ id: upload.id, name: upload.name, abs: upload.abs, parent: upload.parent, dir: false, size: upload.received, mime: upload.mime, modified: new Date().toISOString() });
    return json(res, 200, await driveMeta(node));
  }
  if (p === "/upload/drive/v3/files" && req.method === "POST" && url.searchParams.get("uploadType") === "multipart") {
    if (control.quota && usingService(req)) return quotaError(res);
    const raw = (await readBody(req)).toString("utf8");
    const boundary = (req.headers["content-type"] ?? "").match(/boundary=(.+)$/)?.[1];
    const parts = raw.split(`--${boundary}`).map((part) => part.split("\r\n\r\n").slice(1).join("\r\n\r\n").replace(/\r\n$/, ""));
    const meta = JSON.parse(parts[1]);
    const id = newId();
    const abs = path.join(WRITE_DIR, `${id}.gdoc`);
    fs.writeFileSync(abs, parts[2] ?? "");
    const node = addWritten({ id, name: meta.name, abs, parent: meta.parents?.[0] ?? null, dir: false, size: (parts[2] ?? "").length, mime: "application/vnd.google-apps.document", modified: new Date().toISOString() });
    return json(res, 200, await driveMeta(node));
  }
  const content = p.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/);
  if (content && req.method === "PATCH") {
    const node = nodes.get(decodeURIComponent(content[1]));
    if (!node) return json(res, 404, { error: { message: "File not found" } });
    fs.writeFileSync(node.abs, await readBody(req));
    node.modified = new Date().toISOString();
    return json(res, 200, await driveMeta(node));
  }

  if (p === "/drive/v3/files") {
    const q = url.searchParams.get("q") ?? "";
    const parent = q.match(/'([^']+)' in parents/)?.[1];
    if (!nodes.has(parent)) return json(res, 404, { error: { message: `File not found: ${parent}` } });
    const name = q.match(/name = '((?:[^'\\]|\\.)*)'/)?.[1]?.replace(/\\(.)/g, "$1");
    const files = [];
    for (const node of nodes.values()) if (node.parent === parent && !node.trashed && (name === undefined || node.name === name)) files.push(await driveMeta(node));
    return json(res, 200, { files });
  }
  const file = p.match(/^\/drive\/v3\/files\/([^/]+)(\/export)?$/);
  if (file) {
    const node = nodes.get(decodeURIComponent(file[1]));
    if (!node || node.trashed) return json(res, 404, { error: { message: "File not found" } });
    if (req.method === "PATCH") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      if (body.name) node.name = body.name;
      if (body.trashed) node.trashed = true;
      return json(res, 200, await driveMeta(node));
    }
    if (file[2]) {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(fs.readFileSync(node.abs, "utf8").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    }
    if (url.searchParams.get("alt") === "media") return sendFile(req, res, node.abs, node.mime);
    const meta = await driveMeta(node);
    if ((url.searchParams.get("fields") ?? "").includes("capabilities")) {
      meta.capabilities = { canAddChildren: !control.readonly };
      // Folders the service account reads are in a shared drive unless the quota switch is on.
      if (!control.quota) meta.driveId = "mock-shared-drive";
    }
    return json(res, 200, meta);
  }
  json(res, 404, { error: { message: "Unknown Drive endpoint" } });
}

// ---- Canned intelligence ---------------------------------------------------------------

const THEMES = [
  { match: /concert|showcase|music|choir|orchestra/i, headline: "The stage is set", cta: "Join us", tags: ["#WinterConcert", "#PerformingArts", "#SchoolMusic"], category: "Concert", purpose: "Celebrate a term of music and drama and give every performer a real audience.", highlight: true },
  { match: /science|stem|lab/i, headline: "Curiosity on show", cta: "See the projects", tags: ["#ScienceFair", "#STEM", "#YoungScientists"], category: "Academic", purpose: "Show enquiry-led learning in action through pupils' own experiments.", highlight: false },
  { match: /open day|admission/i, headline: "Come and see for yourself", cta: "Book your visit", tags: ["#OpenDay", "#Admissions", "#BritishEducation"], category: "Open day", purpose: "Welcome prospective families and let them experience a school day.", highlight: true },
  { match: /basketball|sport|football|finals/i, headline: "Four houses. One trophy.", cta: "Cheer them on", tags: ["#HouseSport", "#Basketball", "#SchoolSpirit"], category: "Sports", purpose: "Bring the whole school together around the house competition.", highlight: true },
  { match: /model united nations|mun|debate/i, headline: "Students take the floor", cta: "Follow the debate", tags: ["#MUN", "#StudentLeadership", "#GlobalCitizens"], category: "Academic", purpose: "Develop student leadership, public speaking and global awareness.", highlight: true },
  { match: /bake|charity|fundrais/i, headline: "Baked with heart", cta: "See the total", tags: ["#Charity", "#Community", "#BakeSale"], category: "Community", purpose: "Raise money for the school's chosen charity.", highlight: false },
  { match: /reading|book|library/i, headline: "A week lost in books", cta: "Read more", tags: ["#ReadingWeek", "#LoveReading", "#PrimarySchool"], category: "Academic", purpose: "Build a love of reading across the Primary years.", highlight: false },
  { match: /university|sixth form|careers/i, headline: "Next stop: university", cta: "Meet the universities", tags: ["#SixthForm", "#UniversityFair", "#FutureReady"], category: "Careers", purpose: "Help Sixth Form students explore their next step.", highlight: false },
];
const themeFor = (text) => THEMES.find((theme) => theme.match.test(text)) ?? { headline: text.slice(0, 40), cta: "Find out more", tags: ["#SchoolLife", "#Tbilisi"], category: "Community", purpose: null, highlight: false };
const shortOf = (text) => (/British International School of Tbilisi/.test(text.slice(text.lastIndexOf("for ") > -1 ? 0 : 0)) && !/for British-Georgian Academy/.test(text) ? "BIST" : "BGA");

function eventInfo(text) {
  const folder = text.match(/Folder name: (.+)/)?.[1] ?? "Event";
  const date = folder.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
  const title = folder.replace(/\d{4}-\d{2}-\d{2}/, "").trim();
  const notes = text.split("Notes found in the folder:")[1]?.split("Use only what")[0]?.trim() ?? "";
  const theme = themeFor(title);
  const has = !/no description document/.test(notes);
  const body = notes.split("\n").filter((line) => line.trim() && !/^#|^Date:|^Place:|^Why we|^Key messages|^Purpose|^Audience|^Please|\d{4}-\d{2}-\d{2}/.test(line));
  return {
    title,
    starts_on: date,
    ends_on: notes.match(/(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/)?.[2] ?? null,
    time_text: notes.match(/(\d{1,2}:\d{2}(?:[–-]\d{1,2}:\d{2})?)/)?.[1] ?? null,
    location: notes.match(/(?:Place: |, )((?:Main Hall|Science Wing|Sports Hall|Auditorium))/)?.[1] ?? null,
    category: theme.category,
    purpose: has ? (notes.match(/(?:Why we do it|Purpose): (.+)/i)?.[1] ?? theme.purpose) : null,
    description: has ? body.slice(1, 4).join(" ").slice(0, 600) || null : null,
    audience: notes.match(/Audience: (.+)/)?.[1] ?? null,
    key_messages: notes.match(/Key messages?: (.+)/)?.[1] ?? null,
    suggest_highlight: theme.highlight,
    suggest_reason: theme.highlight ? "A whole-school moment with strong visuals and an audience of parents: worth a campaign." : "A good community story, but one post is enough.",
  };
}

function imageInfo(text) {
  const name = text.match(/photo \("([^"]+)"\)/)?.[1] ?? "photo";
  const quality = 3 + (parseInt(hash(name).slice(0, 2), 16) % 3);
  return {
    description: pickBy(name, ["Wide shot of the hall with the audience in soft focus and warm stage light behind.", "Close view of pupils mid-activity, lit from the side, with plenty of clean space above them.", "A group moment from the event with strong colour and a clear centre of attention.", "Detail shot with shallow focus; works well as a background behind text."]),
    subjects: ["pupils", "event", "school hall"],
    mood: pickBy(`${name}m`, ["warm and celebratory", "focused and calm", "energetic"]),
    quality,
    best_for: quality >= 4 ? ["cover", "carousel slide"] : ["carousel slide", "background for text"],
    focal_x: 35 + (parseInt(hash(name).slice(2, 4), 16) % 30),
    focal_y: 30 + (parseInt(hash(name).slice(4, 6), 16) % 25),
    identifiable_children: false,
    notes: quality >= 5 ? "" : "Crop slightly tighter on the left third.",
  };
}

function videoInfo(text) {
  const name = text.match(/clip \("([^"]+)"\)/)?.[1] ?? "clip.mp4";
  return {
    summary: `A six-second vertical clip (${name}). It opens on a slow push-in across the room, holds on the main action in the middle and ends on a wider view with the audience reacting.`,
    orientation: "vertical",
    scenes: [
      { start: "0:00", end: "0:02", description: "Slow push-in, lights in soft focus", shot: "wide", quality: 4, good_for: "hook" },
      { start: "0:02", end: "0:04", description: "The main action, centre frame, steady", shot: "medium", quality: 5, good_for: "emotional peak" },
      { start: "0:04", end: "0:06", description: "Pull back to the audience applauding", shot: "wide", quality: 4, good_for: "ending" },
    ],
    best_moments: [
      { start: "0:02", end: "0:04", why: "Sharpest and most expressive part of the clip" },
      { start: "0:04", end: "0:06", why: "Natural ending with applause" },
    ],
    speech: "",
    quotes: [],
    audio_notes: "Room sound and applause only; usable under music.",
    issues: ["Slight shake in the first second"],
    suggested_uses: ["Reel opener", "Recap b-roll"],
  };
}

function brandInfo(text) {
  const bist = /\(BIST\)/.test(text);
  return {
    summary: `**Logo.** Use the full-colour crest on white or very light backgrounds and the reversed white version on brand colour or photography. Keep clear space equal to the height of the crest's shield on all sides. Never stretch, recolour or place the crest on a busy part of a photo.\n\n**Colour.** ${bist ? "Deep blue #0F3D6E leads, supported by teal #1B9AAA, with amber #F2B544 as a sparing accent." : "Navy #12284C leads, supported by crimson #B5121B, with gold #E8B44A as a sparing accent."} White and a warm off-white are the main backgrounds.\n\n**Typography.** ${bist ? "Plus Jakarta Sans" : "Montserrat"} for headings in bold or semibold, Inter for body copy. Headlines in sentence case, never all capitals for more than three words.\n\n**Photography.** Natural light, real moments, pupils absorbed in what they are doing. Avoid posed line-ups and heavy filters.\n\n**Tone.** Warm, confident and specific.\n\n**Don't.** No drop shadows on the logo, no gradients behind text, no more than two typefaces.`,
    colors: bist ? { primary: "#0F3D6E", secondary: "#1B9AAA", accent: "#F2B544", background: "#FFFFFF", text: "#14171F" } : { primary: "#12284C", secondary: "#B5121B", accent: "#E8B44A", background: "#FFFFFF", text: "#14171F" },
    heading_font: bist ? "Plus Jakarta Sans" : "Montserrat",
    body_font: "Inter",
    tagline: null,
  };
}

function parseEvents(text) {
  const events = [];
  const pattern = /EVENT \[(evt_[a-z0-9]+)\]: (.+?)( \(marked HIGHLIGHT[^)]*\))?( \(SPONSORED[^)]*\))?\n([\s\S]*?)(?=\nEVENT \[|\nALREADY SCHEDULED|$)/g;
  let match;
  while ((match = pattern.exec(text))) {
    const body = match[5];
    events.push({
      id: match[1],
      title: match[2].trim(),
      highlight: !!match[3],
      sponsored: !!match[4],
      date: body.match(/- Dates: (\d{4}-\d{2}-\d{2})/)?.[1] ?? null,
      videos: [...body.matchAll(/- \[(med_[a-z0-9]+)\] VIDEO/g)].map((m) => m[1]),
      photos: [...body.matchAll(/- \[(med_[a-z0-9]+)\] PHOTO/g)].map((m) => m[1]),
    });
  }
  return events;
}

function plan(text) {
  const range = text.match(/from (\d{4}-\d{2}-\d{2}) .*? to (\d{4}-\d{2}-\d{2})/);
  const today = text.match(/Today is (\d{4}-\d{2}-\d{2})/)?.[1] ?? range?.[1];
  const from = range && range[1] > today ? range[1] : today;
  const to = range?.[2] ?? addDays(from, 28);
  const taken = new Set();
  const ideas = [];
  const all = ["instagram", "facebook", "linkedin"];
  const push = (event, offset, format, phase, time, title, hook, concept, angle, media, production, rationale) => {
    let date = addDays(event.date, offset);
    if (date < from || date > to) return;
    if (format !== "story") {
      while (taken.has(date) && date <= to) date = addDays(date, 1);
      if (date > to) return;
      taken.add(date);
    }
    ideas.push({ event_id: event.id, title, format, phase, platforms: format === "story" ? ["instagram", "facebook"] : all, date, time, hook, concept, caption_angle: angle, media_ids: media, needs_production: production, rationale });
  };
  // "MOCK:ARCS" in the marketer's note brings back the old several-posts-per-event plans, to check
  // that the server keeps one post per event whatever the model proposes.
  const arcs = text.includes("MOCK:ARCS");
  for (const event of parseEvents(text.split("EVENTS TO PLAN AROUND")[1] ?? "")) {
    if (!event.date) continue;
    const theme = themeFor(event.title);
    if (!arcs) {
      // One event, one post: a carousel only when it is sponsored, a reel when there is footage.
      const format = event.sponsored && event.photos.length >= 3 ? "carousel" : event.videos.length ? "video" : "static";
      const before = /open day|fair|webinar|workshop|concert|meeting/i.test(event.title);
      push(event, before ? -4 : 1, format, before ? "teaser" : "recap", before ? "12:30" : "19:00", before ? `${event.title}: join us` : `${event.title} in pictures`, theme.headline, format === "carousel" ? "Five photographs with one line each, ending on the call to action." : format === "video" ? "The best moments cut to music, ending on an end card." : "One strong photograph with a short headline, the date and the place.", "What it is, when and where, and what to do next.", format === "carousel" ? event.photos.slice(0, 6) : format === "video" ? event.videos.slice(0, 3) : event.photos.slice(0, 1), format === "video" && event.videos.length === 0, `One post for this event: ${format === "carousel" ? "sponsored, so a carousel" : format === "video" ? "footage on file, so a reel" : "a static post"}.`);
      continue;
    }
    if (event.highlight) {
      push(event, -4, "static", "teaser", "12:30", `Save the date: ${event.title}`, `${event.title} is almost here.`, "A clean announcement with the date, time and place over the strongest photo from last time.", "Tell families exactly when and where, and why it is worth coming.", event.photos.slice(0, 1), false, "A static is the clearest way to land a date four days out.");
      push(event, -2, "video", "teaser", "19:00", `Behind the scenes: ${event.title}`, "Two days to go. Here is what rehearsals look like.", "Fast cuts of preparation: hands, faces, the room filling up. Ends on the date.", "Build anticipation by showing the work that goes in.", event.videos.slice(0, 2), event.videos.length === 0, "Video first: a rehearsal reel will travel further than another graphic.");
      push(event, 0, "story", "live", "09:00", `Today: ${event.title}`, "It is today.", "Three story frames through the day: setting up, doors open, first moment.", "Informal, live, in the moment.", [], false, "Stories keep the day itself present without crowding the feed.");
      push(event, 1, "video", "recap", "19:00", `${event.title} in 30 seconds`, theme.headline, "The best moments cut to music: opening shot, three peaks, the applause, end card.", "Lead with the feeling, thank everyone who took part.", event.videos, true, "The recap reel is the highest-reach post of the arc, so it goes out while people still care.");
      push(event, 3, "carousel", "recap", "12:30", `${event.title}: the moments`, "Swipe for the moments you might have missed.", "Six of the strongest photographs, one moment per slide.", "Let the photos speak; name year groups, not individuals.", event.photos.slice(0, 6), false, "Plenty of strong photos on file, so a carousel extends the story for two more days.");
    } else {
      const carousel = event.photos.length >= 4;
      push(event, 1, carousel ? "carousel" : "static", "recap", "12:30", `${event.title} in pictures`, theme.headline, carousel ? "Five photographs with one line each." : "One strong photograph with a short headline.", "Keep it light: what happened and who took part.", event.photos.slice(0, carousel ? 5 : 1), false, "Not a highlighted event, so one light post is enough.");
    }
  }
  ideas.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const videos = ideas.filter((idea) => idea.format === "video").length;
  return { summary: arcs ? `Each highlighted event gets a teaser, day-of stories and a recap led by video; the others get one light post. ${videos} of the ${ideas.length} posts are video.` : `One post per event, ${videos} of them reels; carousels only for sponsored events.`, ideas };
}

/** A pretend translation: the same words with a marker, so tests can see the target language. */
function translation(text) {
  const to = text.match(/Write this post's copy in (English|Georgian)/)?.[1] ?? "English";
  const grab = (label) => text.match(new RegExp(`- ${label}: (.*)`))?.[1]?.trim() ?? "";
  const captionBlock = text.split("CAPTION (without hashtags)\n")[1]?.split("\n\nWORDS ON THE VISUAL")[0] ?? "";
  const slides = [...text.matchAll(/^\s+\d+\. (.+?) — (.*)$/gm)].map((m) => ({ title: `[${to}] ${m[1]}`, body: `[${to}] ${m[2]}` }));
  return { caption: `[${to}] ${captionBlock}`, headline: `[${to}] ${grab("headline")}`, subheadline: grab("subheadline") ? `[${to}] ${grab("subheadline")}` : "", cta: grab("cta") ? `[${to}] ${grab("cta")}` : "", slides };
}

function copy(text) {
  const event = text.match(/EVENT \[[^\]]+\]: (.+?)(?: \(marked|\n)/)?.[1]?.trim();
  const idea = text.match(/THE IDEA\n- Title: (.+)/)?.[1]?.trim();
  const subject = event || idea || "School life";
  const format = text.match(/- Format: (.+)/)?.[1]?.trim() ?? "Static";
  const wanted = (text.match(/- Platforms: (.+?)\. Write/)?.[1] ?? "Instagram, Facebook, LinkedIn").toLowerCase();
  const bist = /for British International School of Tbilisi/.test(text);
  const school = bist ? "British International School of Tbilisi" : "British-Georgian Academy";
  const tag = bist ? "#BIST" : "#BGA";
  const theme = themeFor(`${subject} ${idea ?? ""}`);
  const date = text.match(/- Dates: (\d{4}-\d{2}-\d{2})/)?.[1];
  const when = date ? new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) : null;
  const time = text.match(/- Time: (.+)/)?.[1];
  const place = text.match(/- Location: (.+)/)?.[1];
  const purpose = text.match(/- Purpose: (.+)/)?.[1];
  const revised = /This is a revision/.test(text);
  const where = [when, time, place].filter(Boolean).join(" · ");
  const detail = purpose ? purpose.replace(/\.$/, "") : `${subject} brings our community together`;
  const out = {
    title: idea || subject,
    headline: revised ? `${subject}` : theme.headline,
    subheadline: where,
    cta: theme.cta,
    slides: [],
    video: null,
    caption: `${theme.headline} ${detail}.${where ? `\n\n📅 ${where}` : ""}\n\n${theme.cta} 👉`,
    hashtags: [tag, "#ExploreBGA".replace("BGA", bist ? "BIST" : "BGA")],
    alt_text: `Photograph from ${subject} at ${school}, with the headline “${theme.headline}”.`,
  };
  if (/carousel/i.test(format)) {
    out.slides = [
      { title: theme.headline, body: `${subject} at ${bist ? "BIST" : "BGA"}` },
      { title: "It starts long before the day", body: "Weeks of preparation, in classrooms and after school." },
      { title: "Everyone has a part", body: "From the youngest year groups to our oldest students." },
      { title: "The moment it comes together", body: "Nerves, focus, then the room goes quiet." },
      { title: "And the feeling afterwards", body: "Pride, relief and a lot of smiles." },
      { title: "Thank you for being there", body: `${theme.cta}: more from ${subject} on our page.` },
    ];
  }
  if (/reel|video/i.test(format)) {
    const clips = [...text.matchAll(/- \[(med_[a-z0-9]+)\] VIDEO "([^"]+)"/g)].map((m) => m[2]);
    const source = (i) => (clips.length ? `${clips[i % clips.length]} 0:0${(i * 2) % 6}–0:0${((i * 2) % 6) + 2}` : "to be filmed");
    out.video = {
      hook: `${theme.headline} Open on the strongest two seconds, no title card.`,
      duration: "24 seconds",
      beats: [
        { time: "0–2s", visual: `Hook shot (${source(0)})`, on_screen_text: theme.headline, audio: "Music in on the first frame" },
        { time: "2–7s", visual: `Preparation, hands and faces (${source(1)})`, on_screen_text: "Weeks in the making", audio: "Beat builds" },
        { time: "7–14s", visual: `The main moment, three quick cuts (${source(2)})`, on_screen_text: "", audio: "Drop on the cut" },
        { time: "14–20s", visual: `Reactions and applause (${source(3)})`, on_screen_text: "Everyone had a part", audio: "Room sound under music" },
        { time: "20–24s", visual: "End card with logo on brand colour", on_screen_text: theme.cta, audio: "Music out" },
      ],
      cover_text: subject.split(" ").slice(0, 4).join(" "),
      audio_suggestion: "Upbeat instrumental, 110–120 bpm, no lyrics.",
    };
  }
  const short = revised ? " (shorter version)" : "";
  const georgian = /- Language: Georgian/.test(text);
  const both = /- Language: (Georgian and English|English and Georgian)/.test(text);
  if (georgian && !both) {
    out.title = `${subject} (ქართულად)`;
    out.headline = "სცენა მზად არის";
    out.cta = "გელოდებით";
    if (out.slides.length) out.slides = out.slides.map((slide, i) => ({ title: ["სცენა მზად არის", "ყველაფერი მზადებით იწყება", "ყველას თავისი როლი აქვს", "წამი, როცა ყველაფერი ერთიანდება", "და გრძნობა ამის შემდეგ", "მადლობა, რომ ჩვენთან იყავით"][i] ?? slide.title, body: "ჩვენი მოსწავლეები, ერთად." }));
    if (out.video) out.video = { ...out.video, cover_text: "სცენა მზად არის", beats: out.video.beats.map((beat) => ({ ...beat, on_screen_text: beat.on_screen_text ? "კვირების შრომა" : "" })) };
  }
  const ka = (platform) => `🎉 ${subject}: სცენა მზად არის!\n\nჩვენი მოსწავლეები კვირების განმავლობაში ემზადებოდნენ და მზად არიან, გაგიზიაროთ ეს დღე.${where ? `\n\n📍 ${where}` : ""}\n\nგელოდებით! 👉${platform === "linkedin" ? "" : ""}${short}`;
  if (georgian) {
    for (const platform of ["instagram", "facebook", "linkedin"]) {
      if (!wanted.includes(platform)) continue;
      const english = `${theme.headline} ${detail}.${where ? ` ${where}.` : ""}`;
      out[platform] = { caption: both ? `${ka(platform)}\n\n${english}` : ka(platform), hashtags: [tag, ...theme.tags.slice(0, 2), "#Tbilisi"] };
    }
    return out;
  }
  if (wanted.includes("instagram")) {
    out.instagram = {
      caption: `${theme.headline} ✨\n\n${detail}.${where ? `\n\n📍 ${where}` : ""}\n\n${theme.cta}: link in bio.${short}`,
      hashtags: [tag, ...theme.tags, "#Tbilisi", "#BritishEducation"],
    };
  }
  if (wanted.includes("facebook")) {
    out.facebook = {
      caption: `${subject} at ${school}.\n\n${detail}. Parents, grandparents and friends of the school are all part of what makes it special.${where ? `\n\nWhen and where: ${where}.` : ""}\n\nWill we see you there? Tell us in the comments.${short}`,
      hashtags: [tag],
    };
  }
  if (wanted.includes("linkedin")) {
    out.linkedin = {
      caption: `At ${school}, ${subject.toLowerCase()} is more than a date in the calendar. ${detail}.\n\nIt is one of the ways our pupils build confidence, teamwork and a sense of occasion alongside their academic work.${where ? `\n\n${where}.` : ""}${short}`,
      hashtags: [tag, "#BritishEducation", "#Tbilisi", theme.tags[0]],
    };
  }
  return out;
}

const MONTHS = {
  English: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  Georgian: ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"],
};

/** Layout specs for a post visual, the way the design step asks for them. */
function designSpecs(text) {
  const count = Number(text.match(/Return exactly (\d+) slide/)?.[1] ?? 1);
  const georgian = /Language of everything on the visual: Georgian/.test(text);
  const photos = [...new Set([...text.matchAll(/PHOTO (med_[a-z0-9]+)/g)].map((m) => m[1]))];
  const says = text.split("WHAT IT SAYS")[1]?.split("WHAT IT IS FOR")[0] ?? "";
  const about = text.split("WHAT IT IS FOR")[1]?.split("LAYOUTS")[0] ?? "";
  const field = (label) => about.match(new RegExp(`- ${label}: (.+)`))?.[1]?.trim() ?? "";
  const blank = { eyebrow: "", headline: [], subtitle: "", body: "", stat: "", chips: [], people: [], photo: null, gallery: [], groups: [], cta: "", badge: "", tag: "", decor: "none", note: "" };
  const photo = (i, zoom = 1) => (photos.length ? { id: photos[i % photos.length], focus_x: 50, focus_y: 40, zoom } : null);
  const lines = (t) => {
    const words = String(t || "").split(/\s+/).filter(Boolean);
    if (words.length <= 3) return [{ text: words.join(" "), mark: "bar" }];
    const cut = Math.ceil(words.length / 2);
    return [{ text: words.slice(0, cut).join(" "), mark: "bar" }, { text: words.slice(cut).join(" "), mark: "none" }];
  };
  if (/This is a revision/.test(text)) {
    const start = text.lastIndexOf("\n[");
    let current = [];
    try {
      current = JSON.parse(text.slice(start + 1));
    } catch {
      current = [];
    }
    const wish = text.match(/Change request from the marketer: (.+)/)?.[1] ?? "Rebuilt";
    return { slides: current.slice(0, count).map((slide) => ({ ...blank, ...slide, headline: (slide.headline ?? []).map((line) => ({ ...line, mark: line.mark === "bar" ? "soft" : line.mark })), note: `Revised: ${wish}` })) };
  }
  const chips = [];
  const date = field("Dates").match(/(\d{4})-(\d{2})-(\d{2})/);
  if (date) chips.push({ text: `${Number(date[3])} ${MONTHS[georgian ? "Georgian" : "English"][Number(date[2]) - 1]}`, icon: "date", flag: "" });
  if (field("Time") && field("Time") !== "not set") chips.push({ text: field("Time"), icon: "time", flag: "" });
  if (field("Location")) chips.push({ text: field("Location"), icon: "place", flag: "" });
  const headline = says.match(/(?:Headline|Cover title): "([^"]*)"/)?.[1] ?? "";
  const sub = says.match(/Supporting line[^:]*: "([^"]*)"/)?.[1] ?? "";
  const cta = says.match(/Call to action[^:]*: "([^"]*)"/)?.[1] ?? "";
  const slides = [...says.matchAll(/Slide (\d+): "([^"]*)"(?:, then: "([^"]*)")?/g)].map((m) => ({ n: Number(m[1]), title: m[2], body: m[3] ?? "" }));
  if (slides.length && count > 1) {
    const out = slides.slice(0, count).map((slide, i) => {
      if (i === 0) return { ...blank, layout: "photo", headline: lines(slide.title), photo: photo(0), tag: field("Location") ? "" : "", note: "Cover: the strongest photo under the promise" };
      if (i === count - 1) return { ...blank, layout: "closing", headline: lines(slide.title), body: slide.body, cta: cta || "Find out more", photo: photo(i), note: "Closing slide with the call to action" };
      // Inner slides cycle through the layouts, so every layout gets drawn in tests.
      const inner = ["feature", "statement", "split", "poster", "steps", "counter", "quote", "ribbon", "podium", "collage", "date"];
      const layout = inner[(i - 1) % inner.length];
      const extra =
        layout === "steps" || layout === "counter"
          ? { groups: [{ label: layout === "counter" ? "43/45" : "Apply", flag: "", items: [slide.body || "First step"] }, { label: layout === "counter" ? "100%" : "Test", flag: "", items: ["Second step"] }, { label: layout === "counter" ? "5%" : "Interview", flag: "", items: ["Third step"] }] }
          : layout === "quote"
            ? { body: slide.body || slide.title, people: [{ name: "A parent", role: "Year 4", photo: photo(i) }] }
            : layout === "podium"
              ? { people: [{ name: "First Student", role: "1st place", photo: photo(i) }, { name: "Second Student", role: "2nd place", photo: photo(i + 1) }] }
              : layout === "collage"
                ? { gallery: [photo(i), photo(i + 1), photo(i + 2)].filter(Boolean) }
                : layout === "date"
                  ? { stat: "17", eyebrow: "November" }
                  : {};
      return { ...blank, layout, headline: lines(slide.title), body: slide.body, stat: layout === "statement" ? String(i + 1).padStart(2, "0") : "", photo: photo(i), ...extra, note: "One point per slide, a new photo each time" };
    });
    return { slides: out };
  }
  const graphic = /GRAPHIC POST/.test(text);
  const single = graphic
    ? { ...blank, layout: chips.length ? "date" : "statement", stat: chips.length ? (chips[0].text.match(/\d{1,2}/)?.[0] ?? "") : "01", eyebrow: chips.length ? chips[0].text.replace(/^\d+\s*/, "") : "", headline: lines(headline), subtitle: sub, body: sub, chips: chips.slice(1, 3), cta, note: "Graphic post: the date block and the brand pattern, no photo" }
    : chips.length
      ? { ...blank, layout: "announcement", eyebrow: "", headline: lines(headline), subtitle: sub, chips: chips.slice(0, 3), photo: photo(0, 1.2), cta, note: "Event announcement: date and place on white chips, photo in the circle" }
      : { ...blank, layout: "photo", headline: lines(headline), body: sub, photo: photo(0), note: "One strong photo with the headline above it" };
  return { slides: Array.from({ length: count }, () => single) };
}

function brief(text) {
  const title = text.match(/exactly these sections:\n\n# (.+)/)?.[1] ?? "Production brief";
  const line = (label) => text.match(new RegExp(`- ${label}: (.+)`))?.[1] ?? "to confirm";
  const clips = [...text.matchAll(/- \[(med_[a-z0-9]+)\] VIDEO "([^"]+)"/g)].map((m) => m[2]);
  const wishes = text.split("WHAT THE MARKETING TEAM WANTS")[1]?.split("VIDEO PLAYBOOK")[0]?.trim() ?? "";
  const reviewed = !/not reviewed yet/.test(text) && clips.length > 0;
  const src = (i, t) => (clips.length ? `${clips[i % clips.length]} ${t}${reviewed ? "" : " (to confirm against footage)"}` : "Pick-up needed");
  const revision = /This is a revision/.test(text) ? "\n\n> Revised following the marketing team's change request." : "";
  return `# ${title}${revision}

## 1. Snapshot

| | |
|---|---|
| School | ${line("School")} |
| Deliverable | ${line("Deliverable")} |
| Format | ${line("Format")} |
| Platforms | ${line("Platforms")} |
| Deadline | ${line("Deadline")} |

## 2. Objective and key message

Make people who were not in the room feel what it was like to be there, and make the families who were there proud to share it. **One thing to remember:** every pupil had a part, and it showed.

## 3. Audience

Current parents first, then prospective families who are deciding between schools. Both watch on a phone, with the sound off at first.

## 4. Creative direction

Warm, quick and human. Cut on the music, stay close to faces, and let the room sound breathe under the track. ${wishes && !wishes.startsWith("(") ? `The team asked for: ${wishes.split("\n")[0]}` : "No specific wishes were given, so this follows the video playbook."}

## 5. Edit plan

| # | Time | Picture | On-screen text | Sound |
|---|---|---|---|---|
| 1 | 0–2s | ${src(0, "0:02–0:04")} | The stage is set | Music in on frame one |
| 2 | 2–8s | ${src(1, "0:00–0:02")} | Weeks in the making | Beat builds |
| 3 | 8–16s | ${src(0, "0:02–0:04")}, three quick cuts | | Cut on the drop |
| 4 | 16–22s | ${src(1, "0:04–0:06")} | Everyone had a part | Applause under music |
| 5 | 22–26s | End card: logo on brand colour | Thank you | Music out |

## 6. Source footage notes

${clips.length ? clips.map((clip) => `- **${clip}**: ${reviewed ? "use 0:02–0:04 (sharpest, most expressive) and 0:04–0:06 (applause). Avoid the first second, which shakes slightly." : "not reviewed yet. Timecodes above are placeholders until the footage has been watched."}`).join("\n") : "No video files were selected. Everything in the edit plan is a pick-up."}

## 7. Graphics and branding

Logo on the end card only, on the primary brand colour. Captions in the body typeface, white with a soft shadow, inside the safe area. Burn in subtitles for any speech.

## 8. Music and sound

Upbeat instrumental, 110–120 bpm, licensed for social use. Keep the applause from the original audio at the end.

## 9. Must-haves and must-avoids

- Must have: the finale, at least two close-ups of faces, the audience reaction.
- Must avoid: full names of pupils, any pupil without media consent, title cards before the hook.

## 10. Pick-ups needed

${clips.length >= 2 ? "None. The footage covers the story." : "A backstage or preparation shot for beat 2, and a clean wide of the room."}

## 11. Deliverables and export specs

One master at 1080 × 1920, H.264, 25 fps, under 60 MB. One 4:5 crop of the same edit for the feed. Cover frame as a separate JPEG.

## 12. Open questions for marketing

1. Which track do we have a licence for?
2. Should the end card carry the admissions link?`;
}

function chat(body, text) {
  const question = (body.messages?.at(-1)?.content ?? "").toString();
  const events = [...text.matchAll(/- \[evt_[a-z0-9]+\] (\d{4}-\d{2}-\d{2}) · (.+?)( · HIGHLIGHT)?\n/g)].map((m) => ({ date: m[1], title: m[2], highlight: !!m[3] }));
  if (/caption|write|draft/i.test(question)) {
    return `Here is a first draft in the house style:\n\n> **The stage is set.** Months of rehearsal come together this week, and every pupil has a part.\n>\n> Join us in the Main Hall. Doors open at 18:00.\n\nWant it shorter, or adapted for LinkedIn? You can also open **Post Generator** to get all three platform versions and a visual in one go.`;
  }
  const upcoming = events.slice(0, 5);
  if (!upcoming.length) return "There are no events in the knowledge base yet. Add them in **Knowledge Base**, or connect the Google Drive folder in **Settings** and they will appear on the next sync.";
  return `Here is what is coming up:\n\n${upcoming.map((event) => `- **${event.title}** on ${event.date}${event.highlight ? " (highlighted)" : ""}`).join("\n")}\n\n${upcoming.some((event) => event.highlight) ? "The highlighted ones should each get a teaser, day-of stories and a recap reel. " : "None of these is highlighted yet. "}I would start with **${upcoming.find((event) => event.highlight)?.title ?? upcoming[0].title}**: it has the most footage on file, so a reel is realistic.`;
}

const VOICE = `**Personality.** Warm, proud and specific; a school that enjoys its pupils.\n**Openings.** A short statement of the moment, never a question. Often five words or fewer.\n**Length.** Two or three short paragraphs on Instagram, a little longer on Facebook.\n**Structure.** Moment, then what it meant, then one next step.\n**Vocabulary.** "pupils", "our community", "proud", year groups rather than names.\n**Emoji.** One or two, always at the end of a line.\n**Hashtags.** The school tag first, then three to five topical ones, on the last line.\n**Calls to action.** One per post, phrased as an invitation.\n**Language.** English first; Georgian for community announcements.\n**Never.** Exclamation-heavy hype, full names of pupils, more than one link.`;

const STYLE = `**Voice** – Warm, proud and concrete. The school speaks as "we" and puts pupils first.\n**How posts open** – With the moment itself and one emoji: "🎄 ზამთრის კონცერტი უკვე ამ პარასკევს!", "🏆 გილოცავთ, მე-9 კლასელებო!"\n**Structure and length** – Three short paragraphs separated by blank lines; details (date, place) on their own line with 📍 or 🗓.\n**Copywriting techniques** – Direct address to parents, a concrete number or name of a year group, a closing invitation.\n**Vocabulary** – "ჩვენი მოსწავლეები", "გელოდებით", "ერთად"; never "უნიკალური" or "საუკეთესო".\n**Emoji** – Two to four per post: one opening the first line, the rest as line markers (📍 🗓 👉). None mid-sentence.\n**Hashtags** – Three or four at the very end on one line; #BGA always first, then the event tag, then #Tbilisi.\n**Calls to action** – "გელოდებით!" or a link invitation with 👉.\n**Language** – Georgian for community posts; English only for names of programmes.\n**Never** – No long paragraphs, no hashtags inside sentences, no pupils' surnames.`;

// What a screenshot of a published post "says". The image itself is not read here.
const SCREENSHOTS = [
  { caption: "🎄 ზამთრის კონცერტი უკვე ამ პარასკევს!\n\nჩვენი მოსწავლეები კვირების განმავლობაში ემზადებოდნენ და მზად არიან, გაგიზიარონ მუსიკა, რომელიც გულით შეასრულეს.\n\n🗓 20 დეკემბერი, 18:30\n📍 მთავარი დარბაზი\n\nგელოდებით! 👉\n\n#BGA #WinterConcert #Tbilisi", language: "Georgian", media_type: "static", visual_notes: "Full photo of the choir on stage; a blue panel on the right with a bold white title in capitals; white logo bottom left." },
  { caption: "🏆 გილოცავთ, მე-9 კლასელებო!\n\nმეცნიერების კვირეულზე წარმოდგენილმა ქარის ტურბინამ ჟიურის პირველი ადგილი დაიმსახურა.\n\nვამაყობთ თქვენი შრომით და ცნობისმოყვარეობით. 👏\n\n#BGA #ScienceFair #Tbilisi", language: "Georgian", media_type: "carousel", visual_notes: "Carousel cover: pupils around a model turbine, photo cropped in a flower shape on white, small blue lion symbol bottom left." },
  { caption: "Open Day at BGA 🎓\n\nMeet our teachers, walk the campus by Lisi Lake and see a school day for yourself.\n\n🗓 Saturday 17 January, 11:00\n👉 Register through the link in bio\n\n#BGA #OpenDay #BritishEducation #Tbilisi", language: "English", media_type: "static", visual_notes: "Solid blue background with a large white capital headline and a small italic line; white symbol bottom right." },
];
let screenshotCount = 0;
function screenshot(body) {
  const hasImage = (body.messages ?? []).some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "image"));
  if (!hasImage) return { is_post: false, caption: "", platform: "unknown", media_type: "unknown", language: "", visual_notes: "" };
  const sample = SCREENSHOTS[screenshotCount++ % SCREENSHOTS.length];
  return { is_post: true, caption: sample.caption, platform: "instagram", media_type: sample.media_type, language: sample.language, visual_notes: sample.visual_notes };
}

function answerClaude(body) {
  const system = Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : body.system ?? "";
  const user = (body.messages ?? [])
    .map((m) => (typeof m.content === "string" ? m.content : m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n")))
    .join("\n");
  const text = `${system}\n${user}`;
  const props = body.output_config?.format?.schema?.properties;
  if (props) {
    if (props.ideas) return stats.plan++, JSON.stringify(plan(user));
    if (props.suggest_highlight) return JSON.stringify(eventInfo(user));
    if (props.focal_x) return JSON.stringify(imageInfo(user));
    if (props.heading_font) return JSON.stringify(brandInfo(user));
    if (props.caption && !props.title) return JSON.stringify(translation(user));
    if (props.caption) return stats.copy++, (lastPrompt = user), JSON.stringify(copy(user));
    if (props.is_post) return JSON.stringify(screenshot(body));
    if (props.issued_on) return JSON.stringify(listedEvents());
    if (props.sorted) return JSON.stringify(sortedEntries(user));
    if (props.slides) return stats.design++, JSON.stringify(designSpecs(user));
    return "{}";
  }
  if (user.includes("Write a production brief")) return brief(user);
  if (/style guide|voice profile/.test(user)) return /Georgian|ქართ|[ა-ჰ]/.test(user) ? STYLE : VOICE;
  return chat(body, text);
}

// ---- Pretend calendars and school web pages ---------------------------------------------
// Feeds are written relative to today, so the tests keep working whatever the date is.

const today = () => new Date().toISOString().slice(0, 10);
const compact = (date) => date.replace(/-/g, "");
const feedControl = { drop: new Set(), rename: new Map(), closed: false, issue: 1 };
const nextMonday = (date) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
};

/** What Claude "reads" in a newsletter's list of upcoming events. */
function listedEvents() {
  const t = today();
  const issue = feedControl.issue;
  const events = [
    { title: "Children's Mental Health Week", starts_on: addDays(t, 3), ends_on: addDays(t, 7), time_text: null, location: null, audience: "Whole School" },
    { title: "Primary Parent Meetings", starts_on: addDays(t, 3), ends_on: null, time_text: "15:40–17:20", location: "Online", audience: null },
    { title: "Virtual Open Day", starts_on: addDays(t, 5), ends_on: null, time_text: "13:00–15:00", location: null, audience: "Whole School" },
    { title: "Lisi Lake Charity Run", starts_on: addDays(t, 6), ends_on: null, time_text: "15:30–16:30", location: "Lisi Lake", audience: null },
    { title: "Afternoon Tea with the Principal", starts_on: addDays(t, 17), ends_on: null, time_text: "14:15–15:30", location: "Space Cafe", audience: "KS4&5 Y10–13" },
    { title: "Afternoon Tea with the Principal", starts_on: addDays(t, 19), ends_on: null, time_text: "14:15–15:30", location: "Space Cafe", audience: "KS3 Y7–9" },
    { title: "Autumn Book Fair", starts_on: addDays(t, -200), ends_on: null, time_text: null, location: "Library", audience: null },
  ];
  // The next issue repeats one event with a new time and announces another.
  if (issue > 1) {
    events[3].time_text = "16:00–17:00";
    events.push({ title: "Spring Concert", starts_on: addDays(t, 40), ends_on: null, time_text: "18:00–19:30", location: "Theatre", audience: "Whole School" });
  }
  return { issued_on: t, events };
}

/** How the brain "sorts" calendar entries: by a few telling words in the title. */
function sortedEntries(user) {
  const sorted = [];
  for (const line of user.split("\n")) {
    const match = line.match(/^\[(e\d+)\] [^·]+· ([^·]+)/);
    if (!match) continue;
    const title = match[2].trim();
    const internal = /observation|edupage|behaviour -|duty rota|data drop|test z/i.test(title);
    const date = /holiday|break|last day|term|exam|independence|new year|parent meeting|reports/i.test(title);
    const big = /show|concert|open day|sports day|graduation|festival|talent|competition/i.test(title);
    const category = internal ? "Admin" : /holiday|break|independence|new year/i.test(title) ? "Holiday" : /exam/i.test(title) ? "Exams" : /trip/i.test(title) ? "Trip" : /competition/i.test(title) ? "Competition" : big ? "Show" : date ? "Term dates" : "Event";
    const highlight = !internal && !date && big;
    sorted.push({ key: match[1], kind: internal ? "internal" : date ? "date" : "event", category, highlight, reason: highlight ? `“${title}” brings families in and gives strong pictures.` : "" });
  }
  return { sorted };
}

function vevent(lines) {
  return ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
}

function schoolFeed(school) {
  const t = today();
  const firstOfMonth = `${t.slice(0, 8)}01`;
  const year = Number(t.slice(0, 4));
  const entries = [
    ["Winter Break", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, 3))}`, `DTEND;VALUE=DATE:${compact(addDays(t, 21))}`, `UID:${school}-break@google.com`, "SUMMARY:Winter Break"])],
    ["Last Day of Term", vevent([`DTSTART;VALUE=DATE:${compact(t)}`, `DTEND;VALUE=DATE:${compact(addDays(t, 1))}`, `UID:${school}-lastday@google.com`, "SUMMARY:Last Day of Term\\, Non-Uniform Day", "DESCRIPTION:School finishes at 12:00.\\nBuses leave at 12:15.", "LOCATION:Whole School"])],
    ["Father Christmas Visit", vevent([`DTSTART:${compact(addDays(t, 2))}T043000Z`, `DTEND:${compact(addDays(t, 2))}T080000Z`, `UID:${school}-santa@google.com`, "SUMMARY:Father Christmas Visit", "LOCATION:Theatre", "DESCRIPTION:<b>EYFS</b> and Year 1<br>Parents welcome &amp; photos allowed", "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Reminder", "TRIGGER:-PT30M", "END:VALARM"])],
    ["Staff Briefing", vevent([`DTSTART;TZID=Asia/Tbilisi:${compact(addDays(t, -14))}T081500`, `DTEND;TZID=Asia/Tbilisi:${compact(addDays(t, -14))}T083000`, "RRULE:FREQ=WEEKLY", `UID:${school}-briefing@google.com`, "SUMMARY:Staff Briefing"])],
    ["Whole School Assembly", vevent([`DTSTART;TZID=Asia/Tbilisi:${compact(firstOfMonth)}T090000`, `DTEND;TZID=Asia/Tbilisi:${compact(firstOfMonth)}T094500`, "RRULE:FREQ=MONTHLY;COUNT=4", `UID:${school}-assembly@google.com`, "SUMMARY:Whole School Assembly", "LOCATION:Sports Hall 1"])],
    ["Independence Day of Georgia", vevent([`DTSTART;VALUE=DATE:${year - 5}0526`, `DTEND;VALUE=DATE:${year - 5}0527`, "RRULE:FREQ=YEARLY", `UID:${school}-independence@google.com`, "SUMMARY:Independence Day of Georgia"])],
    ["Sports Day", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, 150))}`, `DTEND;VALUE=DATE:${compact(addDays(t, 151))}`, `UID:${school}-sportsday@google.com`, "SUMMARY:Sports Day"])],
    ["Christmas Bazaar", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, -10))}`, `UID:${school}-bazaar@google.com`, "SUMMARY:Christmas Bazaar"])],
    ["Autumn Fair", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, -60))}`, `UID:${school}-autumn@google.com`, "SUMMARY:Autumn Fair"])],
    ["Cancelled Trip", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, 12))}`, `UID:${school}-trip@google.com`, "STATUS:CANCELLED", "SUMMARY:Cancelled Trip"])],
    ["Open Day", vevent([`DTSTART;TZID=Asia/Tbilisi:${compact(addDays(t, 30))}T110000`, `DTEND;TZID=Asia/Tbilisi:${compact(addDays(t, 30))}T140000`, `UID:${school}-openday@google.com`, "SUMMARY:Open Day", "LOCATION:Campus"])],
    // The way real school calendars are kept: staff-only entries, one entry per programme,
    // a break entered day by day, and a timetable system's half-day markers.
    ["Official Observation Cycle 2", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, 8))}`, `UID:${school}-observation@google.com`, "SUMMARY:Official Observation Cycle 2", "DESCRIPTION:პროგრამა: Secondary"])],
    ...[9, 10].map((n) => ["Downloads of reports from Edupage", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, n))}`, `UID:${school}-edupage${n}@google.com`, "SUMMARY:Downloads of reports from Edupage", "DESCRIPTION:პროგრამა: Secondary"])]),
    ...["DP", "Secondary", "Georgian Programme"].map((programme, index) => ["Maths Competition", vevent([`DTSTART;VALUE=DATE:${compact(addDays(t, 40))}`, `UID:${school}-maths${index}@google.com`, "SUMMARY:Maths Competition", `DESCRIPTION:პროგრამა: ${programme}`])]),
    ...[0, 1, 2, 3, 4, 7].map((n) => ["Half Term Break", vevent([`DTSTART;VALUE=DATE:${compact(addDays(nextMonday(addDays(t, 60)), n))}`, `UID:${school}-halfterm${n}@google.com`, "SUMMARY:Half Term Break", "DESCRIPTION:პროგრამა: Foundation"])]),
    ["AMHOLIDAY", vevent([`DTSTART;TZID=Asia/Tbilisi:${compact(addDays(t, 25))}T083000`, `DTEND;TZID=Asia/Tbilisi:${compact(addDays(t, 25))}T132800`, "UID:Event-101", "SUMMARY:AMHOLIDAY", "LOCATION:Unknown Location"])],
    ["AMHOLIDAY", vevent([`DTSTART;TZID=Asia/Tbilisi:${compact(addDays(t, 25))}T132900`, `DTEND;TZID=Asia/Tbilisi:${compact(addDays(t, 25))}T162900`, "UID:Event-102", "SUMMARY:PMHOLIDAY"])],
  ];
  const body = entries
    .filter(([name]) => !feedControl.drop.has(name))
    .map(([name, text]) => (feedControl.rename.has(name) ? text.replace(`SUMMARY:${name}`, `SUMMARY:${feedControl.rename.get(name)}`) : text));
  return ["BEGIN:VCALENDAR", "PRODID:-//Stand-in//Calendar//EN", "VERSION:2.0", `X-WR-CALNAME:${school.toUpperCase()} School Calendar`, "X-WR-TIMEZONE:Asia/Tbilisi", ...body, "END:VCALENDAR"].join("\r\n");
}

/** A team calendar read through its secret address: meetings, shoots, and the platform's own entries. */
function teamFeed() {
  const t = today();
  const own = [...calendarEntries.values()].filter((entry) => entry.status !== "cancelled" && entry.calendarId === "c_marketing0001@group.calendar.google.com");
  const body = [
    vevent([`DTSTART;TZID=Asia/Tbilisi:${compact(addDays(t, -21))}T130000`, `DTEND;TZID=Asia/Tbilisi:${compact(addDays(t, -21))}T140000`, "RRULE:FREQ=WEEKLY", "UID:team-weekly@google.com", "SUMMARY:Marketing Weekly"]),
    vevent([`DTSTART:${compact(addDays(t, 1))}T060000Z`, `DTEND:${compact(addDays(t, 1))}T130000Z`, "UID:team-podcast@google.com", "SUMMARY:Podcast recording", "LOCATION:Studio"]),
    vevent([`DTSTART:${compact(addDays(t, 4))}T073000Z`, `DTEND:${compact(addDays(t, 4))}T083000Z`, "UID:team-shoot@google.com", "SUMMARY:Video shooting: Christmas greeting"]),
    ...own.map((entry) => vevent([entry.start.date ? `DTSTART;VALUE=DATE:${compact(entry.start.date)}` : `DTSTART:${compact(entry.start.dateTime.slice(0, 10))}T${entry.start.dateTime.slice(11, 19).replace(/:/g, "")}`, `UID:${entry.id}@google.com`, `SUMMARY:${entry.summary}`])),
  ];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Marketing", "X-WR-TIMEZONE:Asia/Tbilisi", ...body, "END:VCALENDAR"].join("\r\n");
}

/** The same team calendar as the Google Calendar API returns it. */
function teamItems(calendarId) {
  const t = today();
  const at = (days, time) => ({ dateTime: `${addDays(t, days)}T${time}:00+04:00`, timeZone: "Asia/Tbilisi" });
  const own = [...calendarEntries.values()].filter((entry) => entry.status !== "cancelled" && entry.calendarId === calendarId);
  const preset =
    calendarId === "c_holidays00001@group.calendar.google.com"
      ? [{ id: "hol-newyear", status: "confirmed", summary: "New Year's Day", start: { date: addDays(t, 14) }, end: { date: addDays(t, 15) } }]
      : [
          { id: "api-weekly", status: "confirmed", summary: "Marketing Weekly", start: at(-21, "13:00"), end: at(-21, "14:00"), recurrence: ["RRULE:FREQ=WEEKLY"] },
          { id: "api-podcast", status: "confirmed", summary: "Podcast recording", location: "Studio", start: at(1, "10:00"), end: at(1, "17:00"), htmlLink: "https://www.google.com/calendar/event?eid=podcast", updated: new Date().toISOString() },
          { id: "api-shoot", status: "confirmed", summary: "Video shooting: Christmas greeting", description: "Bring the <b>red</b> backdrop", start: at(4, "11:30"), end: at(4, "12:30") },
          { id: "api-celebration", status: "confirmed", summary: "End of term celebration", start: { date: addDays(t, 6) }, end: { date: addDays(t, 7) } },
        ];
  return [...preset.filter((item) => !feedControl.drop.has(item.summary)), ...own];
}

const TINY_PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n", "latin1");

function handleSite(req, res, url) {
  const p = url.pathname;
  const html = (body) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><title>School</title><style>body{font:16px sans-serif}</style></head><body><nav><a href="/site/calendar">Calendar</a></nav>${body}</body></html>`);
  };
  const ical = p.match(/^\/gcal\/calendar\/ical\/([^/]+)\/(public|private-[^/]+)\/basic\.ics$/);
  if (ical) {
    const id = decodeURIComponent(ical[1]);
    const text = id === "school-bist@group.calendar.google.com" ? schoolFeed("bist") : id === "school-bga@group.calendar.google.com" ? schoolFeed("bga") : id === "c_marketing0001@group.calendar.google.com" && ical[2] !== "public" ? teamFeed() : null;
    if (!text || (feedControl.closed && ical[2] === "public")) {
      res.writeHead(404, { "Content-Type": "text/html" });
      return res.end("<html><body>Not Found</body></html>");
    }
    res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8" });
    return res.end(text);
  }
  if (p === "/site/calendar") return html(`<h1>School Calendar</h1><iframe loading="lazy" style="border:0" src="https://calendar.google.com/calendar/embed?src=school-bist%40group.calendar.google.com&amp;ctz=Asia%2FTbilisi" width="800" height="600"></iframe>`);
  if (p === "/site/newsletter") {
    const issues = feedControl.issue > 1 ? ["13.02.2026", "06.02.2026", "16.01.2026"] : ["06.02.2026", "16.01.2026"];
    return html(`<h1>Newsletters</h1>${issues.map((date) => `<h2>Newsletter ${date}</h2><a href="/site/files/${date}-Newsletter.pdf">Download</a>`).join("")}`);
  }
  if (p.startsWith("/site/files/") && p.endsWith(".pdf")) {
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": TINY_PDF.length });
    return res.end(TINY_PDF);
  }
  if (p === "/site/whats-on") return html(`<h1>What's on</h1><table><tr><td>Mon 9th</td><td>Primary Parent Meetings</td><td>Online</td></tr><tr><td>Thu 12th</td><td>Lisi Lake Charity Run</td><td>Lisi Lake</td></tr></table><p>${feedControl.issue > 1 ? "Updated this week." : "See you there."}</p>`);
  if (p === "/site/about") return html("<h1>About us</h1><p>A page with no calendar on it, only a few words about the school and its values, long enough to count as text.</p>");
  res.writeHead(404, { "Content-Type": "text/html" });
  res.end("<html><body>Not Found</body></html>");
}

// ---- HTTP ------------------------------------------------------------------------------

function json(res, status, value, headers = {}) {
  const text = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...headers });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

const CLAUDE_MODELS = [
  ["claude-fable-5-2", "Claude Fable 5.2"],
  ["claude-opus-5-5", "Claude Opus 5.5"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5"],
  ["claude-haiku-5-5", "Claude Haiku 5.5"],
];
const GEMINI_MODELS = [
  ["gemini-4-hydrogen", "Gemini 4 Hydrogen"],
  ["gemini-3.8-flash", "Gemini 3.8 Flash"],
  ["gemini-nano-banana-2.1", "Nano Banana 2.1"],
];
const uploads = new Map();

async function handleClaude(req, res, url) {
  if (req.headers["x-api-key"] === "invalid") return json(res, 401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
  if (url.pathname === "/v1/models") {
    return json(res, 200, { data: CLAUDE_MODELS.map(([id, display_name]) => ({ type: "model", id, display_name, created_at: "2026-06-01T00:00:00Z" })), has_more: false, first_id: CLAUDE_MODELS[0][0], last_id: CLAUDE_MODELS.at(-1)[0] });
  }
  const body = JSON.parse((await readBody(req)).toString("utf8"));
  const text = answerClaude(body);
  const usage = { input_tokens: 1200, output_tokens: Math.ceil(text.length / 4), cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 };
  const message = { id: `msg_${hash(text).slice(0, 12)}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage };
  await sleep(LATENCY);
  if (!body.stream) return json(res, 200, { ...message, content: [{ type: "text", text }], stop_reason: "end_turn" });
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  send("message_start", { message });
  send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  const size = text.length > 6000 ? 420 : 48;
  for (let i = 0; i < text.length; i += size) {
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: text.slice(i, i + size) } });
    await sleep(text.length > 6000 ? CHUNK_DELAY * 6 : CHUNK_DELAY);
  }
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
  send("message_stop", {});
  res.end();
}

async function handleGemini(req, res, url) {
  const p = url.pathname.replace(/^\/gemini/, "");
  if (p.endsWith("/models")) return json(res, 200, { models: GEMINI_MODELS.map(([id, displayName]) => ({ name: `models/${id}`, displayName, supportedActions: ["generateContent"] })) });
  if (p.startsWith("/upload/") && req.headers["x-goog-upload-command"] === "start") {
    await readBody(req);
    const id = hash(String(Math.random())).slice(0, 14);
    uploads.set(id, { name: `files/${id}`, uri: `${ORIGIN}/gemini/v1beta/files/${id}`, mimeType: req.headers["x-goog-upload-header-content-type"] ?? "video/mp4", state: "ACTIVE" });
    res.writeHead(200, { "x-goog-upload-url": `${ORIGIN}/gemini/upload-session/${id}`, "x-goog-upload-status": "active", "Content-Type": "application/json" });
    return res.end("{}");
  }
  const session = p.match(/^\/upload-session\/(.+)$/);
  if (session) {
    const data = await readBody(req);
    const file = uploads.get(session[1]);
    file.sizeBytes = String(data.length);
    return json(res, 200, { file }, { "x-goog-upload-status": "final" });
  }
  const file = p.match(/\/files\/([^/]+)$/);
  if (file) {
    if (req.method === "DELETE") return json(res, 200, {});
    return json(res, 200, uploads.get(file[1]) ?? { name: `files/${file[1]}`, state: "ACTIVE", uri: `${ORIGIN}/gemini/v1beta/files/${file[1]}` });
  }
  if (p.endsWith("/interactions")) {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    const input = typeof body.input === "string" ? body.input : (body.input ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n");
    await sleep(LATENCY);
    let content;
    if (body.response_format?.type === "image") {
      const [w, h] = { "4:5": [1080, 1350], "9:16": [1080, 1920], "1:1": [1080, 1080], "16:9": [1200, 675] }[body.response_format.aspect_ratio] ?? [1080, 1350];
      const title = input.match(/(?:Headline|Cover title|Slide \d+): "([^"]*)"/)?.[1] ?? "Generated image";
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#12284C"/><stop offset="1" stop-color="#3b1d5a"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.8}" cy="${h * 0.2}" r="${w * 0.28}" fill="#E8B44A" opacity=".85"/><text x="72" y="${h - 220}" font-family="sans-serif" font-weight="700" font-size="84" fill="#fff">${title.replace(/&/g, "&amp;").replace(/</g, "&lt;").slice(0, 22)}</text><text x="72" y="${h - 130}" font-family="sans-serif" font-size="34" fill="#fff" opacity=".8">Simulated image model output</text></svg>`;
      content = [{ type: "image", mime_type: "image/png", data: (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64") }];
    } else {
      const props = body.response_format?.schema?.properties ?? {};
      if (props.caption && !props.title) {
        content = [{ type: "text", text: JSON.stringify(translation(input)) }];
        return json(res, 200, { id: `int_${hash(input).slice(0, 12)}`, status: "completed", model: body.model, steps: [{ type: "model_output", content }], usage: { total_input_tokens: 1200, total_output_tokens: 300 } });
      }
      if (props.caption) {
        stats.copy++;
        lastPrompt = input;
        // /control?geminibusy=1 makes every Gemini text model answer "high demand", like the free tier does.
        if (control.geminibusy) return json(res, 503, { error: { code: 503, message: `${body.model} is currently experiencing high demand, spikes in demand are usually temporary. Please try again later.`, status: "UNAVAILABLE" } });
      }
      const text = props.scenes ? JSON.stringify(videoInfo(input)) : props.caption ? JSON.stringify(copy(input)) : "{}";
      content = [{ type: "text", text }];
    }
    return json(res, 200, { id: `int_${hash(input).slice(0, 12)}`, status: "completed", model: body.model, steps: [{ type: "model_output", content }], usage: { total_input_tokens: 5200, total_output_tokens: 640 } });
  }
  json(res, 404, { error: { code: 404, message: `Unknown Gemini endpoint ${p}`, status: "NOT_FOUND" } });
}

indexDrive();
http
  .createServer(async (req, res) => {
    const url = new URL(req.url, ORIGIN);
    try {
      if (url.pathname === "/gtoken") {
        const form = new URLSearchParams((await readBody(req)).toString("utf8"));
        const grant = form.get("grant_type");
        if (grant === "authorization_code") {
          if (form.get("code") !== "mock-code") return json(res, 400, { error: "invalid_grant", error_description: "Bad code" });
          const scope = ["https://www.googleapis.com/auth/drive.file", ...(control.nocalendar ? [] : ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"])].join(" ");
          return json(res, 200, { access_token: "mock-google-token", refresh_token: "mock-refresh-token", expires_in: 3600, token_type: "Bearer", scope });
        }
        if (grant === "refresh_token") {
          if (form.get("refresh_token") !== "mock-refresh-token") return json(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
          return json(res, 200, { access_token: "mock-google-token", expires_in: 3600, token_type: "Bearer" });
        }
        return json(res, 200, { access_token: "mock-drive-token", expires_in: 3600, token_type: "Bearer" });
      }
      // Google's sign-in page: this stand-in agrees straight away.
      if (url.pathname === "/gauth") {
        const back = new URL(url.searchParams.get("redirect_uri"));
        back.searchParams.set("code", "mock-code");
        back.searchParams.set("state", url.searchParams.get("state") ?? "");
        res.writeHead(302, { Location: back.toString() });
        return res.end();
      }
      if (url.pathname === "/stats") return json(res, 200, stats);
      if (url.pathname === "/last-prompt") { res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }); return res.end(lastPrompt); }
      if (url.pathname === "/control") {
        for (const key of Object.keys(control)) if (url.searchParams.has(key)) control[key] = url.searchParams.get(key) === "1";
        // Changes to the pretend calendars: feeddrop=Name, feedrename=Old|New, feedclosed=1, issue=2, feedreset=1.
        if (url.searchParams.has("feedreset")) Object.assign(feedControl, { drop: new Set(), rename: new Map(), closed: false, issue: 1 });
        for (const name of url.searchParams.getAll("feeddrop")) feedControl.drop.add(name);
        for (const pair of url.searchParams.getAll("feedrename")) feedControl.rename.set(pair.split("|")[0], pair.split("|")[1]);
        if (url.searchParams.has("feedclosed")) feedControl.closed = url.searchParams.get("feedclosed") === "1";
        if (url.searchParams.has("issue")) feedControl.issue = Number(url.searchParams.get("issue")) || 1;
        return json(res, 200, {
          ...control,
          written: [...written.values()].filter((node) => !node.trashed).map((node) => ({ id: node.id, name: node.name, parent: node.parent, dir: node.dir, size: node.size })),
          calendar: [...calendarEntries.values()].map((entry) => ({ id: entry.id, calendar: CALENDARS.find((item) => item.id === entry.calendarId)?.summary, status: entry.status, summary: entry.summary, start: entry.start, end: entry.end, location: entry.location, description: entry.description, source: entry.source, revisions: entry.revisions ?? 0 })),
        });
      }
      if (url.pathname === "/reindex") {
        indexDrive();
        return json(res, 200, { nodes: nodes.size });
      }
      if (url.pathname.startsWith("/site/") || url.pathname.startsWith("/gcal/")) return handleSite(req, res, url);
      if (url.pathname.startsWith("/gdrive/")) return await handleDrive(req, res, url);
      if (url.pathname.startsWith("/gemini/")) return await handleGemini(req, res, url);
      if (url.pathname.startsWith("/v1/")) return await handleClaude(req, res, url);
      json(res, 404, { error: "unknown mock route" });
    } catch (error) {
      console.error("[mock]", req.method, url.pathname, error);
      if (!res.headersSent) json(res, 500, { error: { message: String(error) } });
      else res.end();
    }
  })
  .listen(PORT, "127.0.0.1", () => console.log(`[mock] Claude, Gemini and Drive stand-ins on ${ORIGIN} (${nodes.size} Drive items from ${FIXTURES})`));
