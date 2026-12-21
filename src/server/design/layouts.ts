// The layouts, each one a pattern from the school's own posts, drawn for any canvas: feed 4:5,
// square, story 9:16 and the wide link format. A layout tries its full type scale first and
// steps down until everything fits its place.
import { flagSvg } from "./art";
import {
  Canvas,
  type Chip,
  type HeadLine,
  type Rect,
  badgeHtml,
  chipSize,
  chipStack,
  chipStackHeight,
  ctaBox,
  ctaHeight,
  doodles,
  esc,
  fontCss,
  hasPhoto,
  headlineHeight,
  headlineHtml,
  layoutHeadline,
  logoBox,
  logoHtml,
  nameTag,
  paragraphHeight,
  paragraphHtml,
  photoFrame,
  swipeCue,
  watermark,
} from "./kit";
import { capsText, textWidth, type TextStyle } from "./measure";
import type { PhotoUse, SlideSpec } from "./spec";

type Draw = () => string;
interface Plan {
  draws: Draw[];
  overflow: number;
}

const SCALES = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58];

/** Runs a layout at decreasing type scales until nothing overflows, then draws it. */
function fit(c: Canvas, plan: (k: number) => Plan) {
  let chosen: Plan | null = null;
  for (const k of SCALES) {
    chosen = plan(k);
    if (chosen.overflow <= 0) break;
  }
  for (const draw of chosen!.draws) c.add(draw());
}

const px = (value: number) => `${Math.round(value * 10) / 10}px`;

function lines(spec: SlideSpec, fallback: string): HeadLine[] {
  const out = spec.headline.filter((line) => line.text.trim());
  return out.length ? out : fallback ? [{ text: fallback, mark: "none" }] : [];
}

/** The main photo of a slide, falling back to the first person's photo. */
function mainPhoto(c: Canvas, spec: SlideSpec): PhotoUse | null {
  if (hasPhoto(c, spec.photo)) return spec.photo;
  const person = spec.people.find((p) => hasPhoto(c, p.photo));
  if (person?.photo) return person.photo;
  // Any photo prepared for this post rather than none: every visual is built on a real picture.
  const any = c.photos.keys().next().value as string | undefined;
  return any ? { id: any, focus_x: 50, focus_y: 40, zoom: 1 } : null;
}

const showLogo = (c: Canvas) => !c.carousel || c.first || c.last;

function eyebrowStyle(c: Canvas): TextStyle {
  return { ...c.theme.display, weight: 600, italic: true };
}

/** Width free between x and the left edge of a circle, over a band of heights. */
function roomBeside(c: Canvas, x: number, y0: number, y1: number, circle: { cx: number; cy: number; r: number } | null, gap: number): number {
  let room = c.W - c.mx - x;
  if (!circle) return room;
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const y = y0 + ((y1 - y0) * i) / steps;
    const dy = y - circle.cy;
    if (Math.abs(dy) < circle.r) room = Math.min(room, circle.cx - Math.sqrt(circle.r * circle.r - dy * dy) - gap - x);
  }
  return Math.max(0, room);
}

function band(c: Canvas, points: [number, number][], color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${c.W}" height="${c.H}" style="position:absolute;left:0;top:0"><polygon points="${points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}" fill="${color}"/></svg>`;
}

function circleShape(c: Canvas, cx: number, cy: number, d: number, color: string): string {
  return `<div style="position:absolute;left:${px(cx - d / 2)};top:${px(cy - d / 2)};width:${px(d)};height:${px(d)};border-radius:50%;background:${color}"></div>`;
}

function logoAndBadge(c: Canvas, spec: SlideSpec, share: number, draws: Draw[]): number {
  if (!showLogo(c)) return c.safeTop;
  const box = logoBox(c, share);
  draws.push(() => logoHtml(c, c.mx, c.safeTop, box.w).html);
  if (spec.badge && c.theme.badges.some((badge) => badge.id === spec.badge)) {
    const h = Math.max(box.h, 84 * c.u);
    draws.push(() => badgeHtml(c, spec.badge, c.safeTop + (box.h - h) / 2, h));
  }
  return c.safeTop + box.h;
}

/** A thin rule with one italic line beneath, as under the school's headlines. */
function ruledSubtitle(c: Canvas, text: string, x: number, y: number, width: number, size: number): { height: number; draw: Draw } {
  const style: TextStyle = { ...c.theme.display, weight: 500, italic: true };
  const ruleH = Math.max(2, 3 * c.u);
  const gap = size * 0.55;
  const textH = paragraphHeight(text, width, { style, max: size, min: size * 0.72, maxLines: 2, lineHeight: 1.22 });
  return {
    height: ruleH + gap + textH,
    draw: () => `<div style="position:absolute;left:${px(x)};top:${px(y)};width:${px(Math.min(width, 150 * c.u))};height:${px(ruleH)};background:${c.theme.ink}"></div>${paragraphHtml(c, text, x, y + ruleH + gap, width, { style, max: size, min: size * 0.72, maxLines: 2, lineHeight: 1.22, slot: "subtitle" }).html}`,
  };
}

/** Speaker's name and role beside a thin vertical rule. */
function personBlock(c: Canvas, name: string, role: string, x: number, y: number, width: number, k: number): { height: number; draw: Draw } {
  const nameStyle: TextStyle = { ...c.theme.display, weight: 800 };
  const roleStyle: TextStyle = { ...c.theme.text, weight: 400, italic: true };
  const inset = 22 * c.u;
  const nameH = name ? paragraphHeight(name, width - inset, { style: nameStyle, max: 50 * c.u * k, min: 30 * c.u, maxLines: 2, lineHeight: 1.08 }) : 0;
  const roleH = role ? paragraphHeight(role, width - inset, { style: roleStyle, max: 32 * c.u * k, min: 24 * c.u, maxLines: 3, lineHeight: 1.25 }) : 0;
  const gap = name && role ? 10 * c.u : 0;
  const height = nameH + gap + roleH;
  return {
    height,
    draw: () =>
      `<div style="position:absolute;left:${px(x)};top:${px(y)};width:${px(Math.max(2, 3 * c.u))};height:${px(height)};background:${c.theme.ink}"></div>` +
      (name ? paragraphHtml(c, name, x + inset, y, width - inset, { style: nameStyle, max: 50 * c.u * k, min: 30 * c.u, maxLines: 2, lineHeight: 1.08, slot: "pname.0" }).html : "") +
      (role ? paragraphHtml(c, role, x + inset, y + nameH + gap, width - inset, { style: roleStyle, max: 32 * c.u * k, min: 24 * c.u, maxLines: 3, lineHeight: 1.25, slot: "prole.0" }).html : ""),
  };
}

// ---- announcement -----------------------------------------------------------------------------

function announcement(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const photo = mainPhoto(c, s);
  const person = s.people[0];
  const D = c.wide ? c.H * 0.86 : W * (c.kind === "square" ? 0.52 : 0.6);
  const cx = c.wide ? W - D / 2 - 30 : W - D * 0.44;
  const cy = c.wide ? c.H * 0.53 : c.vb + D * 0.05 - D / 2;
  const circle = c.wide ? null : { cx, cy, r: D / 2 + 12 * u };
  const chips: Chip[] = s.chips;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, -W * 0.12, c.vt + c.vh * (c.wide ? 0.1 : 0.22), (c.wide ? 0.5 : 0.78) * W, 0.07));
    draws.push(() => band(c, c.wide ? [[W * 0.5, c.H], [W, c.H * 0.16], [W, c.H]] : [[0, c.vt + c.vh * (c.kind === "square" ? 0.84 : 0.9)], [W, c.vt + c.vh * (c.kind === "square" ? 0.5 : 0.56)], [W, c.H], [0, c.H]], t.soft));
    if (photo) draws.push(() => photoFrame(c, photo, { x: cx - D / 2, y: cy - D / 2, w: D, h: D }, { shape: "circle", ring: 12 * u, ringColor: t.circle }));
    let y = logoAndBadge(c, s, c.wide ? 0.19 : 0.28, draws) + 40 * u * k;
    const x = c.mx;
    const fullW = c.wide ? cx - D / 2 - x - 28 * u : W - 2 * x;
    let overflow = 0;
    if (s.eyebrow) {
      const size = 34 * u * k;
      const top = y;
      draws.push(() => paragraphHtml(c, s.eyebrow, x, top, fullW, { style: eyebrowStyle(c), max: size, min: 22 * u, maxLines: 1, slot: "eyebrow" }).html);
      y += size * 1.24 + 10 * u * k;
    }
    // Everything above the portrait in tall frames; the whole left column in the wide one.
    const regionBottom = c.wide ? c.safeBottom : cy - D / 2 - 22 * u;
    const head = layoutHeadline(lines(s, ""), t.display, fullW, { max: (c.wide ? 92 : c.kind === "vertical" ? 104 : c.kind === "square" ? 84 : 96) * u * k, min: 50 * u, maxHeight: Math.max(60, regionBottom - y - (s.subtitle ? 70 * u : 0)), maxLines: 5 });
    const headTop = y;
    draws.push(() => headlineHtml(c, head, x, headTop, fullW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size);
    if (s.subtitle) {
      const sub = ruledSubtitle(c, s.subtitle, x, y + 28 * u * k, Math.min(fullW, W * 0.86), 32 * u * k);
      draws.push(sub.draw);
      y += 28 * u * k + sub.height;
    }
    if (!c.wide) overflow = Math.max(overflow, y - regionBottom);

    // Left column: chips, the speaker, and the call to action at the foot.
    const colW = c.wide ? fullW : cx - D / 2 - x - 18 * u;
    const ctaH = s.cta ? ctaHeight(38 * u * k) : 0;
    const ctaTop = c.safeBottom - ctaH;
    let colY = y + (c.wide ? 26 : 40) * u * k;
    if (chips.length) {
      // Chips above the portrait may use the full width; beside it, only what the circle leaves.
      const chipStyle: TextStyle = { ...t.display, weight: 700 };
      let size = 50 * u * k;
      for (let pass = 0; pass < 3; pass++) {
        const room = roomBeside(c, x, colY, colY + chipStackHeight(chips.length, size), circle, 20 * u);
        size = chipSize(chips, chipStyle, c.wide ? colW : room, 50 * u * k, 24 * u);
      }
      const top = colY;
      const chosen = size;
      draws.push(() => chipStack(c, chips, x, top, { size: chosen, style: chipStyle }).html);
      colY += chipStackHeight(chips.length, size) + 34 * u * k;
    }
    if (person && (person.name || person.role) && !(c.wide && chips.length > 1)) {
      const width = c.wide ? colW : Math.max(colW, roomBeside(c, x, colY, colY + 200 * u, circle, 18 * u));
      const block = personBlock(c, person.name, person.role, x, colY, width, k);
      const top = colY;
      draws.push(() => personBlock(c, person.name, person.role, x, top, width, k).draw());
      colY += block.height + 30 * u * k;
    }
    if (s.cta) draws.push(() => ctaBox(c, s.cta, x, ctaTop, 38 * u * k, colW + (c.wide ? 0 : D * 0.3)).html);
    overflow = Math.max(overflow, colY - (s.cta ? ctaTop - 6 * u : c.safeBottom));
    draws.push(() => swipeCue(c));
    return { draws, overflow };
  });
}

// ---- speaker ---------------------------------------------------------------------------------

function speaker(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const people = s.people.filter((p) => p.name || p.photo).slice(0, 2);
  if (!people.length) people.push({ name: "", role: "", photo: mainPhoto(c, s) });
  const pair = people.length === 2;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, -W * 0.18, c.vt + c.vh * 0.04, W * 0.95, 0.07));
    const logoBottom = logoAndBadge(c, { ...s, badge: "" }, c.wide ? 0.2 : 0.34, draws);
    let overflow = 0;
    // Date and time stacked in a white box running off the right edge.
    const when = s.chips.slice(0, 2);
    let boxBottom = c.safeTop;
    if (when.length) {
      const style: TextStyle = { ...t.display, weight: 800 };
      const size = Math.min(46 * u * k, ...when.map((chip) => ((W * 0.42) / Math.max(1, textWidth(chip.text, 46 * u, style))) * 46 * u));
      const lh = size * 1.06;
      const padY = size * 0.18;
      const h = when.length * lh + padY * 2;
      const top = c.safeTop - padY;
      draws.push(() => {
        c.taken.push({ x: W * 0.55, y: top, w: W * 0.45, h });
        return `<div style="position:absolute;right:0;top:${px(top)};padding:${px(padY)} ${px(c.mx)} ${px(padY)} ${px(size * 0.4)};background:${t.bar};color:${t.barInk};text-align:right">${when.map((chip, i) => `<div class="ln caps" data-slot="chip.${i}" style="${fontCss(style, size)}line-height:${px(lh)};margin-left:auto">${esc(capsText(chip.text))}</div>`).join("")}</div>`;
      });
      boxBottom = top + h;
    }
    const x = c.mx;
    let y = Math.max(logoBottom, boxBottom) + 40 * u * k;
    const textW = c.wide ? W * 0.5 - x : W - 2 * x;
    const portraitLimit = c.wide ? 0 : c.vt + c.vh * (c.kind === "square" ? 0.45 : 0.43);
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 84 : 80) * u * k, min: 46 * u, maxHeight: c.wide ? c.safeBottom - y - 20 * u : portraitLimit - y - 30 * u, maxLines: 4 });
    const headTop = y;
    draws.push(() => headlineHtml(c, head, x, headTop, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size);
    if (s.body && c.wide) {
      const top = y + 20 * u;
      draws.push(() => paragraphHtml(c, s.body, x, top, textW, { style: { ...t.text, weight: 500 }, max: 32 * u * k, min: 22 * u, maxLines: 3, slot: "body" }).html);
    }
    if (!c.wide) overflow = Math.max(overflow, y - (portraitLimit - 24 * u));
    // The portraits start just below the topic, so a short topic leaves them more room.
    const portraitTop = c.wide ? 0 : Math.max(y + 60 * u, c.vt + c.vh * (c.kind === "square" ? 0.36 : 0.33));

    // Portraits: circles on the brand's light colour, name on white bars, role beneath.
    const areaX = c.wide ? W * 0.52 : 0;
    const areaW = c.wide ? W * 0.48 : W;
    const nameSize = (c.wide ? 40 : 46) * u * k;
    const roleSize = 26 * u * k;
    const below = nameSize * 2.3 + roleSize * 2.6 + 24 * u;
    const areaTop = c.wide ? Math.max(c.safeTop + 10, boxBottom + 18 * u) : portraitTop;
    const areaBottom = c.safeBottom - below;
    const D = Math.min(pair ? areaW * 0.47 : areaW * (c.wide ? 0.62 : 0.64), areaBottom - areaTop);
    if (D < 140 * u) overflow = Math.max(overflow, 140 * u - D);
    const centers = pair ? [areaX + areaW / 2 - D * 0.47, areaX + areaW / 2 + D * 0.47] : [areaX + areaW / 2];
    const cy = areaTop + D / 2;
    const maxW = pair ? D * 0.98 : Math.min(areaW - 2 * x, D * 1.5);
    // One size for every name, so a pair reads as a pair.
    const nameStyle: TextStyle = { ...t.display, weight: 800 };
    let sharedName = nameSize;
    for (const person of people) {
      if (!person.name) continue;
      const parts = textWidth(person.name, sharedName, nameStyle) + sharedName * 0.8 > maxW && person.name.includes(" ") ? person.name.split(/\s+/) : [person.name];
      for (const part of parts) {
        const w = textWidth(part, sharedName, nameStyle) + sharedName * 0.8;
        if (w > maxW) sharedName = (sharedName * maxW) / w;
      }
    }
    const nameY = cy + D / 2 - sharedName * 0.7;
    const nameH = Math.max(0, ...people.map((person) => (person.name ? nameTagHeight(c, person.name, sharedName, maxW) : 0)));
    const roles = people.map((person) => person.role.trim());
    const sharedRole = pair && roles[0] && roles[0].toLowerCase() === roles[1].toLowerCase();
    const roleStyle: TextStyle = { ...t.display, weight: 600 };
    people.forEach((person, i) => {
      const cx = centers[i];
      draws.push(() => circleShape(c, cx, cy + D * 0.03, D * 1.04, t.circle));
      if (person.photo) draws.push(() => photoFrame(c, person.photo, { x: cx - D / 2, y: cy - D / 2, w: D, h: D }, { shape: "circle" }));
    });
    people.forEach((person, i) => {
      const cx = centers[i];
      if (person.name) draws.push(() => nameTag(c, person.name, cx, nameY, { maxWidth: maxW, size: sharedName, caps: true, tone: "bar", slot: `pname.${i}` }).html);
      if (person.role && !(sharedRole && i === 1)) {
        const width = sharedRole ? areaW - 2 * x : pair ? D * 0.9 : maxW;
        const left = sharedRole ? areaX + x : cx - width / 2;
        const top = nameY + nameH + 14 * u;
        draws.push(() => paragraphHtml(c, person.role, left, top, width, { style: roleStyle, max: roleSize, min: 18 * u, maxLines: 3, align: "center", lineHeight: 1.2, slot: `prole.${i}` }).html);
      }
    });
    draws.push(() => swipeCue(c));
    return { draws, overflow };
  });
}

function nameTagHeight(c: Canvas, name: string, size: number, maxWidth: number): number {
  const style: TextStyle = { ...c.theme.display, weight: 800 };
  const two = textWidth(name, size, style) + size * 0.8 > maxWidth && name.includes(" ");
  return two ? size * 1.12 * 2 + size * 0.08 : size * 1.12;
}

// ---- photo -----------------------------------------------------------------------------------

function photoStory(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const photo = mainPhoto(c, s);
  const badge = s.badge && t.badges.find((b) => b.id === s.badge);
  fit(c, (k) => {
    const draws: Draw[] = [];
    let overflow = 0;
    if (c.wide) {
      // Photo on the right half, text on the brand colour on the left.
      const split = W * 0.5;
      draws.push(() => photoFrame(c, photo, { x: split, y: 0, w: W - split, h: H }));
      draws.push(() => `<div style="position:absolute;left:${px(split - 2)};top:0;width:${px(90 * u)};height:${px(H)};background:linear-gradient(90deg,${t.bg},${t.bg}00)"></div>`);
      let y = logoAndBadge(c, { ...s, badge: "" }, 0.2, draws) + 34 * u * k;
      const head = layoutHeadline(lines(s, ""), t.display, split - c.mx - 30 * u, { max: 92 * u * k, min: 46 * u, maxHeight: c.safeBottom - y - (s.body ? 80 * u : 0), maxLines: 4 });
      const top = y;
      draws.push(() => headlineHtml(c, head, c.mx, top, split - c.mx - 30 * u, { bleed: true }).html);
      y += headlineHeight(head.lines.length, head.size);
      if (s.body) {
        const bodyTop = y + 24 * u;
        draws.push(() => paragraphHtml(c, s.body, c.mx, bodyTop, split - c.mx - 40 * u, { style: { ...t.text, weight: 500 }, max: 34 * u * k, min: 22 * u, maxLines: 3, slot: "body" }).html);
        y = bodyTop + paragraphHeight(s.body, split - c.mx - 40 * u, { style: { ...t.text, weight: 500 }, max: 34 * u * k, min: 22 * u, maxLines: 3 });
      }
      overflow = y - c.safeBottom;
      return { draws, overflow };
    }
    const logoBottom = logoAndBadge(c, { ...s, badge: "" }, 0.3, draws);
    let y = logoBottom + 44 * u * k;
    const textW = W - 2 * c.mx;
    const minPhoto = c.vh * (c.kind === "square" ? 0.48 : 0.56);
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.kind === "vertical" ? 104 : 96) * u * k, min: 50 * u, maxHeight: c.vb - minPhoto - y - 40 * u - (s.body ? 60 * u : 0), maxLines: 4 });
    const headTop = y;
    draws.push(() => headlineHtml(c, head, c.mx, headTop, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size);
    if (s.body) {
      const bodyTop = y + 22 * u * k;
      const style: TextStyle = { ...t.text, weight: 500 };
      draws.push(() => paragraphHtml(c, s.body, c.mx, bodyTop, textW, { style, max: 32 * u * k, min: 22 * u, maxLines: 2, slot: "body" }).html);
      y = bodyTop + paragraphHeight(s.body, textW, { style, max: 32 * u * k, min: 22 * u, maxLines: 2 });
    }
    const photoTop = Math.min(y + 40 * u * k, c.vb - minPhoto);
    overflow = y + 30 * u - photoTop;
    // The photo fills the lower part edge to edge, melting into the brand colour at its top.
    draws.unshift(() => photoFrame(c, photo, { x: 0, y: photoTop, w: W, h: c.H - photoTop }) + `<div style="position:absolute;left:0;top:${px(photoTop - 1)};width:${px(W)};height:${px(Math.min(150 * u, (c.H - photoTop) * 0.22))};background:linear-gradient(180deg,${t.bg},${t.bg}00)"></div>`);
    if (badge || s.tag) {
      const tabH = (c.kind === "square" ? 104 : 124) * u;
      const tabBottom = c.kind === "vertical" ? c.safeBottom + 40 : c.H;
      draws.push(() => {
        const inner = badge
          ? `<img src="${badge.url}" alt="" style="height:${px(tabH * 0.66)};width:${px(Math.min(W * 0.34, tabH * 0.66 * badge.ratio))};object-fit:contain">`
          : `<span class="caps" data-slot="tag" style="${fontCss({ ...t.display, weight: 800 }, 34 * u)}line-height:1;color:${t.barInk};white-space:nowrap">${esc(capsText(s.tag))}</span>`;
        const tabW = badge ? Math.min(W * 0.34, tabH * 0.66 * badge.ratio) + 70 * u : Math.min(W - 2 * c.mx, textWidth(s.tag, 34 * u, { ...t.display, weight: 800 }) + 80 * u);
        c.taken.push({ x: W / 2 - tabW / 2, y: tabBottom - tabH, w: tabW, h: tabH });
        return `<div style="position:absolute;left:${px(W / 2 - tabW / 2)};top:${px(tabBottom - tabH)};width:${px(tabW)};height:${px(tabH + (c.kind === "vertical" ? 0 : 30 * u))};border-radius:${px(30 * u)} ${px(30 * u)} ${px(c.kind === "vertical" ? 30 * u : 0)} ${px(c.kind === "vertical" ? 30 * u : 0)};background:${t.bar};display:flex;align-items:center;justify-content:center;padding-bottom:${px(c.kind === "vertical" ? 0 : 30 * u)}">${inner}</div>`;
      });
    }
    draws.push(() => swipeCue(c));
    return { draws, overflow };
  });
}

// ---- spotlight (#ACCEPTED) ---------------------------------------------------------------------

function spotlight(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const person = s.people[0] ?? { name: "", role: "", photo: null };
  const photo = hasPhoto(c, person.photo) ? person.photo : mainPhoto(c, s);
  const country = s.chips.filter((chip) => chip.icon !== "money").slice(0, 2);
  const money = s.chips.find((chip) => chip.icon === "money");
  fit(c, (k) => {
    const draws: Draw[] = [];
    let overflow = 0;
    draws.push(() => watermark(c, -W * 0.16, c.vt + c.vh * (c.wide ? 0.3 : 0.5), W * (c.wide ? 0.5 : 0.86), 0.09));
    let y = logoAndBadge(c, s, c.wide ? 0.2 : 0.34, draws) + 30 * u * k;
    const x = c.mx;
    const D = c.wide ? c.H * 0.78 : W * (c.kind === "square" ? 0.44 : 0.52);
    const cx = c.wide ? W - D / 2 - 60 : W - D / 2 - W * 0.06;
    const cy = c.wide ? c.H * 0.5 : c.vb - D / 2 - c.vh * 0.06;
    const textW = c.wide ? cx - D / 2 - x - 30 : W - 2 * x;
    const head = layoutHeadline(lines(s, "#ACCEPTED"), { ...t.display, weight: 800 }, textW, { max: (c.wide ? 150 : 170) * u * k, min: 60 * u, maxHeight: (c.wide ? 160 : 260) * u, maxLines: 2 });
    const headTop = y;
    draws.push(() => headlineHtml(c, head, x, headTop, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size) + 18 * u * k;
    const lightStyle: TextStyle = { ...t.display, weight: 700 };
    if (s.subtitle) {
      const top = y;
      const opts = { style: lightStyle, max: 44 * u * k, min: 26 * u, maxLines: 2, lineHeight: 1.12 };
      draws.push(() => paragraphHtml(c, s.subtitle, x, top, textW, { ...opts, color: t.light, slot: "subtitle" }).html);
      y += paragraphHeight(s.subtitle, textW, opts) + 10 * u * k;
    }
    if (s.body || money) {
      const style: TextStyle = { ...t.display, weight: 600 };
      const size = 30 * u * k;
      const bodyW = s.body ? Math.min(textW * 0.62, textWidth(s.body, size, style) + 4) : 0;
      const top = y;
      if (s.body) draws.push(() => paragraphHtml(c, s.body, x, top, Math.max(bodyW, textW * (money ? 0.5 : 1)), { style, max: size, min: 20 * u, maxLines: 2, color: t.light, lineHeight: 1.15, slot: "body" }).html);
      const bodyH = s.body ? paragraphHeight(s.body, Math.max(bodyW, textW * (money ? 0.5 : 1)), { style, max: size, min: 20 * u, maxLines: 2, lineHeight: 1.15 }) : 0;
      if (money) {
        const sameLine = !c.wide && s.body && bodyH <= size * 1.2 && bodyW + textWidth(money.text, size * 1.05, { ...t.display, weight: 800 }) + 80 * u < W - x;
        const chipTop = sameLine ? top - size * 0.12 : top + bodyH + 12 * u;
        const chipX = sameLine ? x + bodyW + 22 * u : x;
        draws.push(() => chipStack(c, [{ ...money, icon: "none" }], sameLine ? W - c.mx : chipX, chipTop, { size: size * 1.05, side: sameLine ? "right" : "left", style: { ...t.display, weight: 800 } }).html);
        y = Math.max(top + bodyH, chipTop + size * 1.05 * 1.24) + 10 * u;
      } else y += bodyH;
    }
    // Portrait on a white disc with the name tag across its foot.
    const portraitTop = cy - D / 2;
    if (!c.wide) overflow = Math.max(overflow, y + 20 * u - portraitTop);
    draws.push(() => circleShape(c, cx, cy, D + 18 * u, t.bar));
    draws.push(() => photoFrame(c, photo, { x: cx - D / 2, y: cy - D / 2, w: D, h: D }, { shape: "circle" }));
    if (person.name) draws.push(() => nameTag(c, person.name, cx, cy + D * 0.36, { maxWidth: Math.min(D * 1.1, W - cx + D * 0.55 - c.mx * 0.5), size: (c.wide ? 34 : 40) * u * k, tone: "soft", slot: "pname.0" }).html);
    // Country with flag, then the institution in a white box, at the foot on the left.
    const colW = c.wide ? textW : cx - D / 2 - x - 10 * u;
    const tagStyle: TextStyle = { ...t.display, weight: 800 };
    const tagSize = 28 * u * k;
    const tagH = s.tag ? paragraphHeight(s.tag, colW - tagSize, { style: tagStyle, max: tagSize, min: 18 * u, maxLines: 3, lineHeight: 1.12 }) + tagSize * 1.2 : 0;
    const tagTop = (c.wide ? c.safeBottom : c.vb - 46 * u) - tagH;
    if (s.tag) {
      draws.push(() => {
        c.taken.push({ x: 0, y: tagTop, w: x + colW, h: tagH });
        return `<div style="position:absolute;left:0;top:${px(tagTop)};width:${px(x + Math.min(colW, textWidth(capsText(s.tag), tagSize, tagStyle) + tagSize * 1.3))};height:${px(tagH)};background:${t.bar}"></div>${paragraphHtml(c, s.tag, x, tagTop + tagSize * 0.6, colW - tagSize, { style: tagStyle, max: tagSize, min: 18 * u, maxLines: 3, lineHeight: 1.12, color: t.barInk, slot: "tag" }).html}`;
      });
    }
    if (country.length) {
      const size = chipSize(country, { ...t.display, weight: 800 }, colW, 34 * u * k, 20 * u);
      const top = tagTop - (s.tag ? 34 * u : 0) - chipStackHeight(country.length, size);
      draws.push(() => chipStack(c, country, x, top, { size, style: { ...t.display, weight: 800 } }).html);
      overflow = Math.max(overflow, y + 24 * u - top);
    } else overflow = Math.max(overflow, y + 24 * u - tagTop);
    draws.push(() => swipeCue(c));
    return { draws, overflow };
  });
}

// ---- feature --------------------------------------------------------------------------------

function feature(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const photo = mainPhoto(c, s);
  fit(c, (k) => {
    const draws: Draw[] = [];
    const D = c.wide ? c.H * 1.06 : W * (c.kind === "square" ? 0.66 : 0.84);
    const cx = c.wide ? W - D * 0.42 : W * (c.kind === "square" ? 0.66 : 0.6);
    const cy = c.wide ? c.H * 0.56 : c.vb - D * 0.38;
    draws.push(() => circleShape(c, cx, cy, D, t.circle));
    draws.push(() => photoFrame(c, photo, { x: cx - D * 0.45, y: cy - D * 0.45, w: D * 0.9, h: D * 0.9 }, { shape: "circle" }));
    let y = logoAndBadge(c, s, c.wide ? 0.19 : 0.28, draws);
    y = showLogo(c) ? y + 44 * u * k : c.safeTop + 20 * u;
    const x = c.mx;
    const textW = c.wide ? cx - D / 2 - x + 40 * u : W - 2 * x;
    const regionBottom = c.wide ? c.safeBottom : cy - D * 0.45 - 30 * u;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 88 : 92) * u * k, min: 48 * u, maxHeight: regionBottom - y - (s.body ? 90 * u : 0), maxLines: 4 });
    const top = y;
    draws.push(() => headlineHtml(c, head, x, top, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size);
    if (s.body) {
      const style: TextStyle = { ...t.text, weight: 500 };
      const bodyW = c.wide ? textW : W * 0.78;
      const bodyTop = y + 26 * u * k;
      draws.push(() => paragraphHtml(c, s.body, x, bodyTop, bodyW, { style, max: 34 * u * k, min: 22 * u, maxLines: 4, slot: "body" }).html);
      y = bodyTop + paragraphHeight(s.body, bodyW, { style, max: 34 * u * k, min: 22 * u, maxLines: 4 });
    }
    draws.push(() => swipeCue(c));
    return { draws, overflow: y - regionBottom };
  });
}

// ---- list ------------------------------------------------------------------------------------

function listLayout(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const groups = s.groups.length ? s.groups : [{ label: "", flag: "", items: s.chips.map((chip) => chip.text) }];
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, W * 0.42, c.vt + c.vh * 0.36, W * 0.8, 0.07));
    let y = logoAndBadge(c, s, c.wide ? 0.19 : 0.28, draws);
    y = showLogo(c) ? y + 40 * u * k : c.safeTop + 16 * u;
    const x = c.mx;
    const textW = W - 2 * x;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 64 : 78) * u * k, min: 40 * u, maxHeight: 220 * u, maxLines: 2 });
    const top = y;
    draws.push(() => headlineHtml(c, head, x, top, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size) + 36 * u * k;
    const items = groups.reduce((n, group) => n + group.items.length, 0);
    const labelSize = 32 * u * k;
    const labels = groups.filter((group) => group.label).length;
    const avail = c.safeBottom - y - labels * (labelSize * 1.5);
    const boxGap = 16 * u * k;
    const boxH = Math.min(150 * u * k, (avail - Math.max(0, items - 1) * boxGap - (groups.length - 1) * 18 * u) / Math.max(1, items));
    const blockH = labels * labelSize * 1.5 + items * boxH + Math.max(0, items - 1) * boxGap + (groups.length - 1) * 18 * u;
    y += Math.max(0, (c.safeBottom - y - blockH) * 0.4);
    const itemStyle: TextStyle = { ...t.display, weight: 800 };
    const boxW = c.wide ? W * 0.44 : W * 0.66;
    let flip = false;
    for (const [g, group] of groups.entries()) {
      const left = !flip;
      flip = !flip;
      if (group.label) {
        const labelTop = y;
        const labelX = left ? x : W - c.mx;
        draws.push(() => {
          const style: TextStyle = { ...t.display, weight: 800 };
          const flag = group.flag ? `<span style="display:inline-block;vertical-align:middle;margin-${left ? "left" : "right"}:${px(labelSize * 0.35)}">${flagSvg(group.flag, labelSize * 0.82)}</span>` : "";
          const label = `<span class="caps" data-slot="glabel.${g}" style="${fontCss(style, labelSize)}line-height:1;vertical-align:middle">${esc(capsText(group.label))}</span>`;
          return `<div style="position:absolute;${left ? `left:${px(labelX)}` : `right:${px(W - labelX)}`};top:${px(labelTop)};white-space:nowrap;color:${t.ink}">${left ? label + flag : flag + label}</div>`;
        });
        y += labelSize * 1.5;
      }
      for (const [i, item] of group.items.entries()) {
        const boxTop = y;
        const size = Math.min(boxH * 0.34, (36 * u * k * (boxW - 70 * u)) / Math.max(1, textWidth(item, 36 * u * k, itemStyle)), 36 * u * k);
        draws.push(() => {
          c.taken.push({ x: left ? 0 : W - boxW, y: boxTop, w: boxW, h: boxH });
          return `<div style="position:absolute;${left ? "left:0" : "right:0"};top:${px(boxTop)};width:${px(boxW)};height:${px(boxH)};background:${t.bar};display:flex;align-items:center;${left ? `padding-left:${px(x)}` : `justify-content:flex-end;padding-right:${px(c.mx)}`}"><span class="caps" data-slot="gitem.${g}.${i}" style="${fontCss(itemStyle, size)}line-height:1.1;color:${t.barInk};white-space:nowrap">${esc(capsText(item))}</span></div>`;
        });
        y += boxH + boxGap;
      }
      y += 18 * u - boxGap;
    }
    draws.push(() => swipeCue(c));
    return { draws, overflow: Math.max(y - c.safeBottom, 64 * u - boxH) };
  });
}


// ---- statement --------------------------------------------------------------------------------

function statement(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const photo = hasPhoto(c, s.photo) ? s.photo : null;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, W * 0.38, c.vt - c.vh * 0.04, W * 0.8, 0.07));
    let y = logoAndBadge(c, s, c.wide ? 0.19 : 0.28, draws);
    y = showLogo(c) ? y + 40 * u * k : c.safeTop + 20 * u;
    const x = c.mx;
    // The photo gives way before the type does.
    const D = photo ? (c.wide ? c.H * 0.7 : W * (c.kind === "square" ? 0.46 : 0.58)) * Math.max(0.72, k) : 0;
    const pcx = c.wide ? W - D / 2 - 50 : W - D * 0.42;
    const pcy = c.wide ? c.H / 2 : c.vb - D * 0.42;
    const textW = c.wide && photo ? W - D - x - 90 : W - 2 * x;
    if (s.stat) {
      const style: TextStyle = { ...t.display, weight: 800 };
      const size = Math.min((c.wide ? 260 : c.kind === "square" ? 250 : 320) * u * k, (textW * 0.9 * 320 * u) / Math.max(1, textWidth(s.stat, 320 * u, style)));
      const top = y - size * 0.12;
      draws.push(() => `<div class="ln caps" data-slot="stat" style="position:absolute;left:${px(x - size * 0.04)};top:${px(top)};${fontCss(style, size)}line-height:1;color:${t.soft}">${esc(capsText(s.stat))}</div>`);
      y += size * 0.92;
    }
    const regionBottom = photo && !c.wide ? pcy - D / 2 - 26 * u : c.safeBottom;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (s.stat ? 72 : 88) * u * k, min: 44 * u, maxHeight: regionBottom - y - (s.body ? 100 * u : 0), maxLines: 4 });
    const top = y + 10 * u;
    draws.push(() => headlineHtml(c, head, x, top, textW, { bleed: true }).html);
    y = top + headlineHeight(head.lines.length, head.size);
    if (s.body) {
      const style: TextStyle = { ...t.text, weight: 500 };
      const bodyTop = y + 26 * u * k;
      draws.push(() => paragraphHtml(c, s.body, x, bodyTop, textW * 0.94, { style, max: 34 * u * k, min: 22 * u, maxLines: 4, slot: "body" }).html);
      y = bodyTop + paragraphHeight(s.body, textW * 0.94, { style, max: 34 * u * k, min: 22 * u, maxLines: 4 });
    }
    if (photo) draws.unshift(() => photoFrame(c, photo, { x: pcx - D / 2, y: pcy - D / 2, w: D, h: D }, { shape: "circle", ring: 14 * u, ringColor: t.circle }));
    draws.push(() => swipeCue(c));
    return { draws, overflow: y - regionBottom };
  });
}

// ---- greeting ---------------------------------------------------------------------------------

function greeting(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const photo = mainPhoto(c, s);
  fit(c, (k) => {
    const draws: Draw[] = [];
    const floorH = c.vh * (c.wide ? 0.1 : 0.075);
    draws.push(() => `<div style="position:absolute;left:0;top:${px(c.vb - floorH)};width:${px(W)};height:${px(c.H - c.vb + floorH)};background:${t.soft}"></div>`);
    const archW = c.wide ? W * 0.36 : W * (c.kind === "square" ? 0.5 : 0.62);
    const archH = c.vh * (c.wide ? 0.8 : 0.5);
    const archX = c.wide ? W - archW - 70 * u : W - archW - W * 0.08;
    const archY = c.vb - floorH - archH + (c.wide ? 0 : 6 * u);
    draws.push(() => photoFrame(c, photo, { x: archX, y: archY, w: archW, h: archH }, { shape: "arch", ring: 14 * u, ringColor: t.circle }));
    let y = logoAndBadge(c, s, c.wide ? 0.19 : 0.3, draws) + (c.wide ? 40 : 90) * u * k;
    const x = c.mx;
    const textW = c.wide ? archX - x - 40 * u : W - 2 * x;
    const regionBottom = c.wide ? c.safeBottom - floorH : archY - 40 * u;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 84 : 96) * u * k, min: 50 * u, maxHeight: regionBottom - y - (s.body ? 80 * u : 0), maxLines: 4 });
    const top = y;
    draws.push(() => headlineHtml(c, head, x, top, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size);
    if (s.body) {
      const style: TextStyle = { ...t.text, weight: 500 };
      const bodyTop = y + 24 * u * k;
      const bodyW = c.wide ? textW : W * 0.7;
      draws.push(() => paragraphHtml(c, s.body, x, bodyTop, bodyW, { style, max: 32 * u * k, min: 22 * u, maxLines: 3, slot: "body" }).html);
      y = bodyTop + paragraphHeight(s.body, bodyW, { style, max: 32 * u * k, min: 22 * u, maxLines: 3 });
    }
    // Doodles last, so they settle into whatever space is left.
    if (s.decor === "doodles" || s.layout === "greeting") {
      const area: Rect = { x: x * 0.5, y: c.safeTop + 30 * u, w: W - x, h: c.vb - floorH - c.safeTop - 40 * u };
      draws.push(() => doodles(c, area, c.wide ? 7 : 11, ["star", "cloud", "sun", "plane", "sparkle", "flower", "cap", "butterfly", "heart", "sparkle", "star"]));
    }
    draws.push(() => swipeCue(c));
    return { draws, overflow: y - regionBottom };
  });
}

// ---- closing ----------------------------------------------------------------------------------

function closing(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const photo = hasPhoto(c, s.photo) ? s.photo : null;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, W * 0.3, c.vt + c.vh * 0.28, W * 0.9, 0.08));
    const D = photo ? (c.wide ? c.H * 0.74 : W * (c.kind === "square" ? 0.36 : 0.44)) : 0;
    if (photo) {
      const cx = c.wide ? W - D / 2 - 60 : W - D / 2 - c.mx;
      const cy = c.wide ? c.H * 0.5 : c.safeTop + D / 2;
      draws.push(() => photoFrame(c, photo, { x: cx - D / 2, y: cy - D / 2, w: D, h: D }, { shape: "circle", ring: 14 * u, ringColor: t.circle }));
    }
    const x = c.mx;
    const textW = c.wide && photo ? W - D - x - 100 : W - 2 * x;
    let y = c.wide ? c.safeTop + 20 * u : c.vt + c.vh * (c.kind === "square" ? 0.34 : 0.38);
    if (photo && !c.wide) y = Math.max(y, c.safeTop + D + 50 * u);
    const logo = logoBox(c, c.wide ? 0.2 : 0.32);
    const logoTop = c.safeBottom - logo.h;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 80 : 92) * u * k, min: 46 * u, maxHeight: logoTop - y - 200 * u, maxLines: 3 });
    const top = y;
    draws.push(() => headlineHtml(c, head, x, top, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size) + 40 * u * k;
    if (s.cta) {
      const ctaTop = y;
      draws.push(() => ctaBox(c, s.cta, x, ctaTop, 44 * u * k, textW).html);
      y += ctaHeight(44 * u * k) + 24 * u * k;
    }
    if (s.body) {
      const bodyTop = y;
      const style: TextStyle = { ...t.display, weight: 600 };
      draws.push(() => paragraphHtml(c, s.body, x, bodyTop, textW, { style, max: 32 * u * k, min: 22 * u, maxLines: 2, color: t.light, slot: "body" }).html);
      y += paragraphHeight(s.body, textW, { style, max: 32 * u * k, min: 22 * u, maxLines: 2 });
    }
    draws.push(() => logoHtml(c, x, logoTop, logo.w).html);
    draws.push(() => swipeCue(c));
    return { draws, overflow: y + 30 * u - logoTop };
  });
}

export const LAYOUT_RENDERERS: Record<SlideSpec["layout"], (c: Canvas, s: SlideSpec) => void> = {
  announcement,
  speaker,
  photo: photoStory,
  spotlight,
  feature,
  list: listLayout,
  statement,
  greeting,
  closing,
};
