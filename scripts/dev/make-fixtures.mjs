// Builds a pretend Google Drive on disk for local development: event folders with notes,
// placeholder photos and short clips. The mock services in mock-services.mjs serve it.
// Usage: node scripts/dev/make-fixtures.mjs [outputDir]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const out = path.resolve(process.argv[2] || "scripts/dev/fixtures");
const day = (offset) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);

function rng(seed) {
  let s = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const MOODS = {
  stage: { bg: ["#1a0f2e", "#3b1d5a"], dots: ["#ffb86b", "#ff7ab6", "#ffd9a0", "#a78bfa"] },
  lab: { bg: ["#0c2a3a", "#12506b"], dots: ["#7ef0d0", "#9ad7ff", "#e8fff7", "#5eead4"] },
  campus: { bg: ["#f3e9d7", "#e2c9a2"], dots: ["#ffffff", "#f6b26b", "#7fb7a3", "#fde9c8"] },
  sport: { bg: ["#0f2a1d", "#1f5a3a"], dots: ["#f9f871", "#ffffff", "#8ee5a2", "#ffbe55"] },
  warm: { bg: ["#3a1a12", "#8a3b22"], dots: ["#ffd29a", "#ffab76", "#fff1dc", "#ff8a65"] },
  debate: { bg: ["#101a3a", "#24408a"], dots: ["#c7d7ff", "#ffffff", "#8fb0ff", "#ffd27f"] },
  books: { bg: ["#f6efe6", "#e9d6c3"], dots: ["#e07a5f", "#f2cc8f", "#81b29a", "#ffffff"] },
};

async function photo(file, mood, seed, portrait) {
  const random = rng(seed);
  const [w, h] = portrait ? [1200, 1600] : [1600, 1200];
  const palette = MOODS[mood];
  let circles = "";
  for (let i = 0; i < 34; i++) {
    const r = 30 + random() * 190;
    circles += `<circle cx="${(random() * w).toFixed(0)}" cy="${(random() * h).toFixed(0)}" r="${r.toFixed(0)}" fill="${palette.dots[Math.floor(random() * palette.dots.length)]}" opacity="${(0.12 + random() * 0.5).toFixed(2)}" filter="url(#b${i % 3})"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${palette.bg[0]}"/><stop offset="1" stop-color="${palette.bg[1]}"/></linearGradient>
      <radialGradient id="v" cx="50%" cy="45%" r="75%"><stop offset="55%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity="0.35"/></radialGradient>
      <filter id="b0" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="14"/></filter><filter id="b1" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="28"/></filter><filter id="b2" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="6"/></filter>
    </defs>
    <rect width="100%" height="100%" fill="url(#g)"/>${circles}<rect width="100%" height="100%" fill="url(#v)"/></svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 86 }).toFile(file);
}

function clip(file, image, seconds) {
  const args = ["-y", "-loop", "1", "-i", image, "-vf", `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,zoompan=z='min(zoom+0.0012,1.25)':d=${seconds * 25}:s=540x960:fps=25,format=yuv420p`, "-t", String(seconds), "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", file];
  const result = spawnSync("ffmpeg", args, { stdio: "ignore" });
  if (result.status !== 0) return false;
  spawnSync("ffmpeg", ["-y", "-ss", "1", "-i", file, "-frames:v", "1", "-q:v", "4", `${file}.poster.jpg`], { stdio: "ignore" });
  return true;
}

const EVENTS = {
  BGA: [
    {
      folder: `${day(3)} Winter Concert`, mood: "stage", photos: 9, clips: ["choir-finale.mp4", "orchestra-rehearsal.mp4"],
      notes: `Winter Concert\nDate: ${day(3)}, 18:30–20:00\nPlace: Main Hall\n\nOur biggest performing arts evening of the term. The Primary choir, the Senior orchestra and the Year 9 drama group perform for families. Around 300 guests expected.\n\nWhy we do it: to celebrate a term of music and drama and give every performer a real audience.\nKey messages: every child on stage, a full house of families, months of rehearsal.\nPlease film the finale and a short backstage piece.`,
    },
    { folder: `${day(8)} Year 6 Science Fair`, mood: "lab", photos: 6, clips: ["volcano-demo.mp4"], notes: `Year 6 Science Fair\n${day(8)}, 10:00–13:00, Science Wing\n\nPupils present their own experiments to parents and to Years 4 and 5. Twenty-four projects this year, from water filtration to a working wind turbine.\nPurpose: show enquiry-led learning in action.` },
    { folder: `${day(15)} Open Day`, mood: "campus", photos: 5, clips: [], notes: `Open Day for prospective families\n${day(15)}, 11:00–14:00\n\nTours led by pupils, meet the Head, taster lessons in Science and Art. Registration through the admissions page.\nPurpose: admissions for next academic year.\nAudience: prospective parents of children aged 3 to 12.` },
    { folder: `${day(-5)} Charity Bake Sale`, mood: "warm", photos: 5, clips: [], notes: "" },
    { folder: `${day(22)} Inter-House Basketball Finals`, mood: "sport", photos: 6, clips: ["final-seconds.mp4", "warm-up.mp4"], notes: `Inter-House Basketball Finals\n${day(22)}, 15:30, Sports Hall\nThe four houses meet for the Senior and Junior finals. Whole-school event with house colours and a staff half-time game.` },
  ],
  BIST: [
    { folder: `${day(4)} Winter Showcase Evening`, mood: "stage", photos: 7, clips: ["dance-ensemble.mp4"], notes: `Winter Showcase Evening\n${day(4)}, 18:00, Auditorium\n\nAn evening of music, dance and spoken word from Year 3 to Year 13, with an art exhibition in the foyer.\nPurpose: celebrate the creative arts and bring the whole community together before the break.` },
    { folder: `${day(10)} Model United Nations Conference`, mood: "debate", photos: 6, clips: ["opening-ceremony.mp4"], notes: `Model United Nations Conference\n${day(10)} to ${day(11)}\n\nWe host delegates from six schools for two days of committee sessions. Our Sixth Form students chair the committees.\nPurpose: student leadership, public speaking and global awareness.\nKey message: students run the whole conference themselves.` },
    { folder: `${day(18)} Sixth Form University Fair`, mood: "campus", photos: 4, clips: [], notes: "" },
    { folder: `${day(-7)} Primary Reading Week`, mood: "books", photos: 5, clips: [], notes: `Primary Reading Week\nA week of author visits, a book swap and dress-as-a-character day for Years 1 to 6.` },
  ],
};

fs.rmSync(out, { recursive: true, force: true });
const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
let photos = 0;
let clips = 0;
for (const [school, events] of Object.entries(EVENTS)) {
  for (const event of events) {
    const dir = path.join(out, "drive", school, event.folder);
    fs.mkdirSync(path.join(dir, "Photos"), { recursive: true });
    if (event.notes) fs.writeFileSync(path.join(dir, "Event brief.gdoc"), event.notes);
    for (let i = 1; i <= event.photos; i++) {
      await photo(path.join(dir, "Photos", `IMG_${String(4200 + i * 7).padStart(4, "0")}.jpg`), event.mood, `${event.folder}${i}`, i % 3 === 0);
      photos++;
    }
    if (hasFfmpeg && event.clips.length) {
      fs.mkdirSync(path.join(dir, "Videos"), { recursive: true });
      const source = path.join(dir, "Photos", fs.readdirSync(path.join(dir, "Photos"))[0]);
      for (const name of event.clips) if (clip(path.join(dir, "Videos", name), source, 6)) clips++;
    }
  }
}
console.log(`[fixtures] ${photos} photos and ${clips} clips written to ${out}`);
