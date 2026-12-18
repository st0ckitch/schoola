import type Database from "better-sqlite3";
import { now, uid } from "./util";

type DB = Database.Database;

const SCHOOLS = [
  {
    id: "bga",
    short_name: "BGA",
    name: "British-Georgian Academy",
    website: "https://bga.ge",
    colors: { primary: "#12284C", secondary: "#B5121B", accent: "#E8B44A", background: "#FFFFFF", text: "#14171F" },
    fonts: { heading: "Montserrat", body: "Inter" },
    sort: 0,
  },
  {
    id: "bist",
    short_name: "BIST",
    name: "British International School of Tbilisi",
    website: "https://bist.ge",
    colors: { primary: "#0F3D6E", secondary: "#1B9AAA", accent: "#F2B544", background: "#FFFFFF", text: "#14171F" },
    fonts: { heading: "Plus Jakarta Sans", body: "Inter" },
    sort: 1,
  },
];

const INSTRUCTIONS: { topic: string; title: string; content: string }[] = [
  {
    topic: "Tone of voice",
    title: "How we sound",
    content: `We sound like a proud, warm school community: confident without bragging, friendly without being childish.

- Write the way a thoughtful teacher would speak to a parent at the school gate: clear, specific, human.
- Lead with the pupils and what they did, learned or felt. The school is the stage, not the hero.
- Prefer concrete detail ("Year 9 built a working wind turbine") over praise words ("amazing", "incredible", "unforgettable").
- One idea per post. Short sentences. No jargon, no corporate phrasing.
- Celebrate effort and character as much as results.`,
  },
  {
    topic: "Content strategy",
    title: "Format priorities: video first",
    content: `Video works best for us, so it is always the first choice.

1. Reel / short video whenever there is footage or a realistic chance to film: performances, sports, science, trips, behind the scenes, pupil and teacher voices.
2. Carousel when we have several strong photos or a story with steps (before / during / after, "5 moments from…").
3. Static image only for announcements, reminders, dates, results and single hero shots.
4. Stories for same-day, informal moments and for reminding people about a feed post.

Highlighted events always get at least one video. If the footage needs filming or editing, flag it so a production brief can be written.`,
  },
  {
    topic: "Content strategy",
    title: "Campaign arc for highlighted events",
    content: `For an event we want to highlight, plan a small arc instead of one post:

- Teaser, 3 to 7 days before: what is happening, why it matters, how to join or follow.
- Day of: stories and one quick reel or photo from the event itself.
- Recap, within 48 hours: the best reel or carousel while people still care.

Events that are not highlighted get one light post at most. It is fine to skip an event when there is nothing worth saying.`,
  },
  {
    topic: "Platforms",
    title: "Instagram",
    content: `- The first line is the hook. It must make sense on its own, before the "more" cut (about 125 characters).
- Two or three short paragraphs with line breaks. End with one clear call to action.
- Emoji are welcome but sparing: one to three, never replacing words.
- Hashtags go at the very end, on their own line.`,
  },
  {
    topic: "Platforms",
    title: "Facebook",
    content: `- Our Facebook audience is mostly parents, relatives and alumni. Write to them directly and warmly.
- Slightly longer and more explanatory than Instagram: who, what, when, where.
- Links are fine. Hashtags are nearly useless here: zero to three.
- Invite comments with a real question when it fits.`,
  },
  {
    topic: "Platforms",
    title: "LinkedIn",
    content: `- The audience is professionals: prospective parents, staff, partners, the education community.
- Institutional voice. Focus on educational value, outcomes, staff expertise and partnerships.
- Open with the point, not with a greeting. No emoji in the first line and no more than one or two overall.
- Three to five precise hashtags.`,
  },
  {
    topic: "Hashtags",
    title: "Hashtag rules",
    content: `- Start with the school's own hashtag (#BGA or #BIST), then add topical ones.
- Mix one or two broad tags (#BritishEducation, #Tbilisi) with specific ones about the event or subject.
- Never use spammy or engagement-bait tags (#follow4follow, #instagood).
- Keep every hashtag readable: capitalise each word (#ScienceWeek, not #scienceweek).`,
  },
  {
    topic: "Language",
    title: "Language and spelling",
    content: `- British English spelling and vocabulary: "programme", "organise", "pupils", "Year 7", "term".
- Dates as "Friday 12 December". Times in 24-hour format.
- Write the school name in full on first mention in LinkedIn and Facebook posts; the short name is fine on Instagram.
- When a post is requested in Georgian, write natural Georgian from scratch rather than translating the English version word for word.`,
  },
  {
    topic: "Safeguarding",
    title: "Pupils in our content",
    content: `- Never publish a pupil's full name. First name and year group at most ("Nika, Year 10"), and only when it adds to the story.
- Only use photos and video of pupils with media consent. If the main subject of a shot is clearly identifiable, flag it for a consent check.
- No home addresses, exact class timetables or other details that could locate a child.
- Staff may be named in full with their role.`,
  },
  {
    topic: "Admissions",
    title: "Calls to action",
    content: `- Every post ends with one next step, never several.
- Community posts: invite a reaction, a comment or a share.
- Admissions-related posts: point to booking a visit or an open day, or to the admissions page.
- Avoid pushy sales language. We invite, we do not pressure.`,
  },
];

const PLAYBOOKS: { media_type: string; title: string; content: string }[] = [
  {
    media_type: "video",
    title: "Reel / video playbook",
    content: `Goal: stop the scroll in the first second, deliver one feeling or one idea, end with a reason to act.

STRUCTURE
- 0–2 s, hook: the most striking moment or a bold line on screen. Never open on a logo or a title card.
- Middle: three to six fast beats, each 1.5–3 s. Change the shot every time. Show faces and action, not buildings.
- Last 2–3 s: payoff plus call to action, then a short branded end card.

SPECS
- 9:16 vertical, 1080 × 1920. Ideal length 15–30 s, never above 45 s for event content.
- Burn-in captions for all speech. Keep text inside the safe area: clear of the top 250 px and the bottom 340 px.
- Music carries the pace. Cut on the beat.

ON-SCREEN TEXT
- One short line per beat, six words or fewer, large enough to read on a phone at arm's length.

COVER IMAGE
- A strong still with a three-to-five word title. It must look intentional on the profile grid (centre 4:5 crop).

CAPTION
- The first line repeats or completes the video hook. Two or three short lines of context, then the call to action.`,
  },
  {
    media_type: "carousel",
    title: "Carousel playbook",
    content: `Goal: reward every swipe. Each slide earns the next one.

STRUCTURE
- Slide 1 is the cover: a bold promise or question in six to eight words over the best photo. It must work alone in the feed.
- Slides 2 to N-1: one moment or one point per slide. A big photo with a short line beats a paragraph.
- Last slide: the takeaway plus one call to action.
- Five to eight slides. Fewer feels thin, more loses people.

DESIGN
- 4:5 portrait, 1080 × 1350, the same grid, margins and type scale on every slide.
- Photo-led. Text sits on calm areas of the image or on a solid brand-colour panel, never over busy detail.
- Headline 64–96 px, supporting text at least 34 px.
- A small slide counter or progress marker helps people keep swiping. Logo small and consistent, in the same corner throughout.

CAPTION
- Tell the reader why to swipe in the first line. Keep the detail in the slides, not in the caption.`,
  },
  {
    media_type: "static",
    title: "Static post playbook",
    content: `Goal: one message that lands in under two seconds.

WHEN TO USE
- Announcements, dates and reminders, results and awards, a single outstanding photograph, quotes.

DESIGN
- 4:5 portrait, 1080 × 1350.
- One focal point. Either a full-bleed photo with a short headline, or a typographic layout on brand colour. Not both fighting each other.
- Headline of seven words or fewer, 72–110 px. One supporting line at most. Date and time must be instantly readable for anything with a deadline.
- Generous margins of at least 64 px. Logo small, in a corner, never bigger than the headline.
- No more than two typefaces and three colours.

CAPTION
- The image carries the headline, the caption carries the detail: who, when, where, and what to do next.`,
  },
  {
    media_type: "story",
    title: "Story playbook",
    content: `Goal: feel live and personal. Stories are the informal channel.

STRUCTURE
- One to five frames. Each frame is readable in two seconds.
- Use for same-day moments, countdowns, reminders and for pointing people to a new feed post.

DESIGN
- 9:16 vertical, 1080 × 1920. Keep everything important inside the middle area: clear of the top 250 px and the bottom 340 px.
- Big type, minimal text, lots of photo. Leave empty space where an interactive sticker (poll, question, link) will go and say which sticker to add.

COPY
- Conversational and short. One line per frame.`,
  },
];

/** First-run content. Runs once; later edits and deletions by the team are never overwritten. */
export function seedDefaults(d: DB) {
  const seeded = d.prepare("SELECT value FROM settings WHERE key = 'seeded'").get() as { value: string } | undefined;
  if (seeded) return;
  const t = now();
  d.transaction(() => {
    const school = d.prepare(
      `INSERT INTO schools (id, short_name, name, website, colors, fonts, languages, socials, sort, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
    );
    for (const s of SCHOOLS) {
      school.run(s.id, s.short_name, s.name, s.website, JSON.stringify(s.colors), JSON.stringify(s.fonts), JSON.stringify(["English", "Georgian"]), s.sort, t);
    }
    const instruction = d.prepare(
      `INSERT INTO instructions (id, scope, topic, title, content, enabled, sort, created_at, updated_at)
       VALUES (?, 'all', ?, ?, ?, 1, ?, ?, ?)`,
    );
    INSTRUCTIONS.forEach((item, index) => instruction.run(uid("ins"), item.topic, item.title, item.content, index, t, t));
    const playbook = d.prepare(
      `INSERT INTO playbooks (id, media_type, scope, title, content, enabled, sort, created_at, updated_at)
       VALUES (?, ?, 'all', ?, ?, 1, ?, ?, ?)`,
    );
    PLAYBOOKS.forEach((item, index) => playbook.run(uid("pbk"), item.media_type, item.title, item.content, index, t, t));
    d.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('seeded', '1', ?)").run(t);
  })();
}
