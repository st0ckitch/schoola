// Production briefs and the conversational "ask the brain" surface.
import type { Brief, ChatMessage, EventItem, Idea, MediaItem, Platform, School } from "@/lib/types";
import { BRIEF_DELIVERABLES, PLATFORM_LABEL } from "@/lib/constants";
import { mediaByIds, imageBuffer } from "../media";
import { getSettings } from "../settings";
import { todayIn, weekdayName } from "../util";
import { type Block, type ClaudeMessage, claudeText, imageBlock, textBlock } from "./anthropic";
import { describeMedia, eventBrief, playbookFor, roleFor, schoolKnowledge, workspaceKnowledge } from "./context";
import { contentLanguage } from "./create";

function footageLog(media: MediaItem[]): string {
  if (!media.length) return "No source files were selected.";
  return media
    .map((item) => {
      let text = describeMedia(item);
      const meta = item.analysis_meta;
      if (item.kind === "video" && meta?.scenes?.length) {
        text += `\n  Shot log:\n${meta.scenes.map((scene) => `    ${scene.start}–${scene.end} · ${scene.shot} · quality ${scene.quality}/5 · ${scene.description} (${scene.good_for})`).join("\n")}`;
        if (meta.speech) text += `\n  Speech: ${meta.speech}`;
        if (meta.quotes?.length) text += `\n  Soundbites: ${meta.quotes.map((q) => `${q.time} ${q.speaker}: "${q.text}"`).join(" | ")}`;
        if (meta.audio_notes) text += `\n  Sound: ${meta.audio_notes}`;
        if (meta.issues?.length) text += `\n  Issues: ${meta.issues.join("; ")}`;
      }
      if (!item.analysis) text += `\n  (not reviewed yet: ${item.kind === "video" ? "connect Gemini to have the footage watched and logged" : "no description on file"})`;
      return text;
    })
    .join("\n");
}

export interface BriefRequest {
  brief: Brief;
  school: School;
  event: EventItem | null;
  idea: Idea | null;
  feedback?: string | null;
}

export async function writeBrief(request: BriefRequest, onText: (delta: string) => void): Promise<{ text: string; model: string; truncated: boolean }> {
  const settings = getSettings();
  const { brief, school, event, idea } = request;
  const media = mediaByIds(brief.media_ids) as unknown as MediaItem[];
  const deliverable = BRIEF_DELIVERABLES.find((d) => d.id === brief.deliverable);
  const specs = brief.specs ?? {};
  const content: Block[] = [];

  // Photos that nobody has described yet are shown to the model directly.
  const unseen = mediaByIds(brief.media_ids).filter((item) => item.kind === "image" && !item.analysis).slice(0, 8);
  for (const item of unseen) {
    const buffer = await imageBuffer(item, 900);
    if (buffer) content.push(textBlock(`PHOTO ${item.id} "${item.name}":`), imageBlock(buffer));
  }

  const today = todayIn(settings.timezone);
  const language = contentLanguage(brief.language, school).primary;
  let prompt = `Write a production brief for the video and photo team. They will work from this document alone, so it has to be complete, concrete and free of guesswork.

PROJECT
- School: ${school.name} (${school.short_name})
- Working title: ${brief.title}
- Deliverable: ${deliverable?.label ?? brief.deliverable ?? "Short social video"}
- Format: ${specs.aspect ?? deliverable?.aspect ?? "9:16"}, ${specs.duration ?? deliverable?.duration ?? "20–35 sec"}
- Platforms: ${(specs.platforms?.length ? specs.platforms : (["instagram", "facebook"] as Platform[])).map((p) => PLATFORM_LABEL[p]).join(", ")}
- Deadline: ${brief.deadline ? `${brief.deadline} (${weekdayName(brief.deadline)})` : "not set"}
- Today: ${today}

${event ? eventBrief(event.id, { media: false }) : "No event is attached to this brief."}
${idea ? `\nPOST IDEA THIS SERVES\n- ${idea.title}\n${idea.hook ? `- Hook: ${idea.hook}\n` : ""}${idea.concept ? `- Concept: ${idea.concept}\n` : ""}` : ""}
SOURCE MATERIAL (logged by the workspace; timecodes are from the files themselves)
${footageLog(media)}

WHAT THE MARKETING TEAM WANTS
${brief.wishes?.trim() || "(nothing specific was written: propose the strongest treatment the footage and the event support)"}

VIDEO PLAYBOOK
${playbookFor("video", school.id) || "(none)"}

Write the brief in markdown with exactly these sections:

# ${brief.title}
## 1. Snapshot
A two-column table: School, Deliverable, Format, Length, Platforms, Deadline.
## 2. Objective and key message
What this piece must achieve and the one thing a viewer should remember.
## 3. Audience
## 4. Creative direction
Tone, pace, look and feel, how the school's brand shows up. Translate the team's wishes into decisions.
## 5. Edit plan
A table with columns: #, Time, Picture (source file and timecode), On-screen text, Sound. Open with the hook.
## 6. Source footage notes
Per file: what to use, with timecodes, and what to avoid.
## 7. Graphics and branding
Logo, colours, typefaces, captions and subtitles, end card.
## 8. Music and sound
## 9. Must-haves and must-avoids
Include the safeguarding rules that apply.
## 10. Pick-ups needed
Shots or interviews that are missing and would have to be filmed. Write "None" if the footage covers the story.
## 11. Deliverables and export specs
## 12. Open questions for marketing

Language: write the whole brief in ${language}${language === "Georgian" ? ", in natural Georgian as a Georgian producer would write it; translate the section headings too, keep their numbers, and leave file names, timecodes and technical terms such as 9:16 or b-roll as they are" : ""}. On-screen text in the edit plan is in the language the finished piece will be published in.

Rules: cite clips by file name and timecode exactly as logged above and never describe footage that is not in the log. Where a file was not reviewed, say so in section 6 and mark the affected rows of the edit plan "to confirm against footage". Keep it tight: an editor should be able to start work after one read.`;
  if (request.feedback?.trim() && brief.content.trim()) {
    prompt += `\n\nThis is a revision. The current brief is below, followed by the change request. Keep what was not asked to change.\n\nCURRENT BRIEF\n${brief.content}\n\nCHANGE REQUEST\n${request.feedback.trim()}`;
  }
  content.push(textBlock(prompt));

  return claudeText(
    {
      task: "brief",
      system: roleFor(settings.workspaceName),
      knowledge: schoolKnowledge(school.id),
      maxTokens: 32000,
      messages: [{ role: "user", content }],
    },
    onText,
  );
}

export async function brainReply(input: { schoolId: string | null; history: ChatMessage[]; onText: (delta: string) => void; signal?: AbortSignal }): Promise<{ text: string; model: string }> {
  const settings = getSettings();
  const today = todayIn(settings.timezone);
  const knowledge = input.schoolId ? schoolKnowledge(input.schoolId) : workspaceKnowledge();
  const turns = input.history.slice(-24);
  const messages: ClaudeMessage[] = turns.map((message, index) => ({
    role: message.role,
    content: index === turns.length - 1 && message.role === "user" ? `(Today is ${today}, ${weekdayName(today)}.)\n\n${message.content}` : message.content,
  }));
  const system = `${roleFor(settings.workspaceName)}

Right now you are talking with a member of the marketing team in the workspace's Brain. Reply in the language they write to you in (Georgian or English). Answer from the knowledge base. Lead with the answer, keep it short, and use light markdown (short lists, bold for the key item, tables for comparisons). When you are asked to draft content, write it in the house style straight away. If something is not in the knowledge base, say so and say what to add and where (events and media live in Knowledge Base, rules in Brain, the brand kit in Settings).`;
  const result = await claudeText({ task: "brain", system, knowledge, maxTokens: 16000, messages, signal: input.signal }, input.onText);
  return { text: result.text, model: result.model };
}
