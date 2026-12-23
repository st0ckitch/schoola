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
  photoImg,
  shapeRadius,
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
    if (photo) draws.push(() => photoFrame(c, photo, { x: cx - D / 2, y: cy - D / 2, w: D, h: D }, { shape: c.frame, ring: 12 * u, ringColor: t.circle }));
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
    draws.push(() => photoFrame(c, photo, { x: cx - D * 0.45, y: cy - D * 0.45, w: D * 0.9, h: D * 0.9 }, { shape: c.frame, ring: D * 0.05, ringColor: t.circle }));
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
  const frame = !!photo || c.photos.size === 0;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, W * 0.38, c.vt - c.vh * 0.04, W * 0.8, 0.07));
    let y = logoAndBadge(c, s, c.wide ? 0.19 : 0.28, draws);
    y = showLogo(c) ? y + 40 * u * k : c.safeTop + 20 * u;
    const x = c.mx;
    // The photo gives way before the type does.
    const D = frame ? (c.wide ? c.H * 0.7 : W * (c.kind === "square" ? 0.46 : 0.58)) * Math.max(0.72, k) : 0;
    const pcx = c.wide ? W - D / 2 - 50 : W - D * 0.42;
    const pcy = c.wide ? c.H / 2 : c.vb - D * 0.42;
    const textW = c.wide && frame ? W - D - x - 90 : W - 2 * x;
    if (s.stat) {
      const style: TextStyle = { ...t.display, weight: 800 };
      const size = Math.min((c.wide ? 260 : c.kind === "square" ? 250 : 320) * u * k, (textW * 0.9 * 320 * u) / Math.max(1, textWidth(s.stat, 320 * u, style)));
      const top = y - size * 0.12;
      draws.push(() => `<div class="ln caps" data-slot="stat" style="position:absolute;left:${px(x - size * 0.04)};top:${px(top)};${fontCss(style, size)}line-height:1;color:${t.soft}">${esc(capsText(s.stat))}</div>`);
      y += size * 0.92;
    }
    const regionBottom = frame && !c.wide ? pcy - D / 2 - 26 * u : c.safeBottom;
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
    if (frame) draws.unshift(() => photoFrame(c, photo, { x: pcx - D / 2, y: pcy - D / 2, w: D, h: D }, { shape: c.frame, ring: 14 * u, ringColor: t.circle }));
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
    draws.push(() => photoFrame(c, photo, { x: archX, y: archY, w: archW, h: archH }, { shape: c.frame === "circle" ? "arch" : c.frame, ring: 14 * u, ringColor: t.circle }));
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
      draws.push(() => photoFrame(c, photo, { x: cx - D / 2, y: cy - D / 2, w: D, h: D }, { shape: c.frame, ring: 14 * u, ringColor: t.circle }));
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

// ---- split -----------------------------------------------------------------------------------

/** A photo panel with only its inner edge shaped, so the frame of the look shows where it meets the text. */
function photoPanel(c: Canvas, use: PhotoUse | null, rect: Rect, inner: "bottom" | "right"): string {
  if (!use || !c.photos.has(use.id)) return "";
  const R = Math.min(rect.w, rect.h) * 0.5;
  const big = (inner === "bottom" ? rect.w : rect.h) * 0.5;
  const radius =
    c.frame === "circle"
      ? inner === "bottom" ? `0 0 ${px(big)} ${px(big)} / 0 0 ${px(R * 0.5)} ${px(R * 0.5)}` : `0 ${px(R * 0.5)} ${px(R * 0.5)} 0 / 0 ${px(big)} ${px(big)} 0`
      : c.frame === "arch"
        ? inner === "bottom" ? `0 0 ${px(R)} 0` : `0 ${px(R)} 0 0`
        : c.frame === "leaf"
          ? inner === "bottom" ? `0 0 ${px(R * 0.9)} 0` : `0 0 ${px(R * 0.9)} 0`
          : inner === "bottom" ? `0 0 ${px(40 * c.u)} ${px(40 * c.u)}` : `0 ${px(40 * c.u)} ${px(40 * c.u)} 0`;
  c.taken.push(rect);
  return `<div style="position:absolute;left:${px(rect.x)};top:${px(rect.y)};width:${px(rect.w)};height:${px(rect.h)};overflow:hidden;border-radius:${radius};background:${c.theme.circle}">${photoImg(c, use, rect.w, rect.h)}</div>`;
}

/** The logo on a small plate in the brand colour, for corners where a photo sits. */
function logoPlate(c: Canvas, x: number, y: number, share: number): { html: string; bottom: number } {
  const box = logoBox(c, share);
  if (!box.h) return { html: "", bottom: y };
  const padX = 28 * c.u;
  const padY = 22 * c.u;
  // A corner tab in the brand colour, its outer corners rounded into the photo so it reads as part of the frame.
  const r = 34 * c.u;
  const w = x + box.w + padX;
  const h = y + box.h + padY;
  const tab = `<div style="position:absolute;left:0;top:0;width:${px(w)};height:${px(h)};background:${c.theme.bg};border-bottom-right-radius:${px(r)}"></div>` + `<svg xmlns="http://www.w3.org/2000/svg" width="${(r * 2).toFixed(0)}" height="${(r * 2).toFixed(0)}" viewBox="0 0 2 2" style="position:absolute;left:${px(w)};top:0"><path d="M0 0H1A1 1 0 0 0 0 1Z" fill="${c.theme.bg}"/></svg>` + `<svg xmlns="http://www.w3.org/2000/svg" width="${(r * 2).toFixed(0)}" height="${(r * 2).toFixed(0)}" viewBox="0 0 2 2" style="position:absolute;left:0;top:${px(h)}"><path d="M0 0V1A1 1 0 0 1 1 0Z" fill="${c.theme.bg}"/></svg>`;
  const html = `${tab}${logoHtml(c, x, y, box.w).html}`;
  return { html, bottom: y + box.h };
}

function split(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, u } = c;
  const photo = mainPhoto(c, s);
  // The photo goes on top wherever the canvas is tall enough; only the wide format puts it beside
  // the text, where a side panel still shows most of a landscape photo.
  const top = !c.wide;
  fit(c, (k) => {
    const draws: Draw[] = [];
    let overflow = 0;
    let x: number;
    let y: number;
    let textW: number;
    let bleed = true;
    if (top) {
      // A landscape photo wants a wider, shorter panel; a portrait one a taller panel.
      const info = photo ? c.photos.get(photo.id) : undefined;
      const ratio = info ? info.width / info.height : 1;
      const share = c.kind === "vertical" ? (ratio > 1.3 ? 0.42 : 0.5) : c.kind === "square" ? (ratio > 1.3 ? 0.46 : 0.54) : ratio > 1.3 ? 0.46 : 0.54;
      const photoBottom = c.vt + c.vh * share;
      draws.push(() => photoPanel(c, photo, { x: 0, y: 0, w: W, h: photoBottom }, "bottom"));
      if (showLogo(c)) draws.push(() => logoPlate(c, c.mx, c.safeTop, 0.26).html);
      x = c.mx;
      y = photoBottom + 46 * u * k;
      textW = W - 2 * x;
    } else {
      const pw = W * (c.wide ? 0.46 : 0.44);
      draws.push(() => photoPanel(c, photo, { x: 0, y: 0, w: pw, h: c.H }, "right"));
      x = pw + 52 * u;
      textW = W - x - c.mx;
      bleed = false;
      const logo = logoBox(c, c.wide ? 0.17 : 0.24);
      if (showLogo(c)) draws.push(() => logoHtml(c, x, c.safeTop, logo.w).html);
      y = (showLogo(c) ? c.safeTop + logo.h : c.safeTop) + 40 * u * k;
    }
    if (s.eyebrow) {
      const size = 32 * u * k;
      const at = y;
      draws.push(() => paragraphHtml(c, s.eyebrow, x, at, textW, { style: eyebrowStyle(c), max: size, min: 20 * u, maxLines: 1, slot: "eyebrow" }).html);
      y += size * 1.24 + 10 * u * k;
    }
    const ctaH = s.cta ? ctaHeight(36 * u * k) : 0;
    const bottom = c.safeBottom - (ctaH ? ctaH + 24 * u : 0);
    const chipStyle: TextStyle = { ...t.display, weight: 700 };
    const chipsH = s.chips.length ? chipStackHeight(s.chips.length, chipSize(s.chips, chipStyle, textW, 40 * u * k, 22 * u)) + 26 * u : 0;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (top ? 86 : 74) * u * k, min: 42 * u, maxHeight: Math.max(60, bottom - y - chipsH - (s.body ? 70 * u : 0)), maxLines: 4 });
    const headTop = y;
    draws.push(() => headlineHtml(c, head, x, headTop, textW, { bleed }).html);
    y += headlineHeight(head.lines.length, head.size);
    if (s.body) {
      const style: TextStyle = { ...t.text, weight: 500 };
      const at = y + 22 * u * k;
      const opts = { style, max: 32 * u * k, min: 22 * u, maxLines: 3 };
      draws.push(() => paragraphHtml(c, s.body, x, at, textW, { ...opts, slot: "body" }).html);
      y = at + paragraphHeight(s.body, textW, opts);
    }
    if (s.chips.length) {
      const size = chipSize(s.chips, chipStyle, textW, 40 * u * k, 22 * u);
      const at = y + 26 * u * k;
      draws.push(() => chipStack(c, s.chips, x, at, { size, style: chipStyle, bleed }).html);
      y = at + chipStackHeight(s.chips.length, size);
    }
    if (s.cta) draws.push(() => ctaBox(c, s.cta, x, c.safeBottom - ctaH, 36 * u * k, textW, bleed).html);
    overflow = y - bottom;
    draws.push(() => swipeCue(c));
    return { draws, overflow };
  });
}

// ---- collage ---------------------------------------------------------------------------------

function collage(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, u } = c;
  const shots = [...s.gallery, s.photo, ...s.people.map((p) => p.photo)].filter((use, i, all): use is PhotoUse => !!use && c.photos.has(use.id) && all.findIndex((other) => other?.id === use.id) === i).slice(0, 4);
  if (!shots.length) {
    const fallback = mainPhoto(c, s);
    if (fallback) shots.push(fallback);
  }
  const radius = c.frame === "rounded" || c.frame === "circle" ? 30 * u : 0;
  const tile = (use: PhotoUse, r: Rect, i: number) => {
    c.taken.push(r);
    const corner = c.frame === "arch" && i === 0 ? `${px(r.w / 2)} ${px(r.w / 2)} 0 0` : c.frame === "leaf" ? `${px(Math.min(r.w, r.h) * 0.45)} 0 ${px(Math.min(r.w, r.h) * 0.45)} 0` : px(radius);
    return `<div style="position:absolute;left:${px(r.x)};top:${px(r.y)};width:${px(r.w)};height:${px(r.h)};overflow:hidden;border-radius:${corner};background:${t.circle}">${photoImg(c, use, r.w, r.h)}</div>`;
  };
  fit(c, (k) => {
    const draws: Draw[] = [];
    const gap = 14 * u;
    let area: Rect;
    let overflow = 0;
    if (c.wide) {
      const colW = W * 0.4;
      let y = logoAndBadge(c, s, 0.18, draws) + 30 * u * k;
      const head = layoutHeadline(lines(s, ""), t.display, colW - c.mx, { max: 72 * u * k, min: 40 * u, maxHeight: c.safeBottom - y - 60 * u, maxLines: 4 });
      const at = y;
      draws.push(() => headlineHtml(c, head, c.mx, at, colW - c.mx, { bleed: true }).html);
      y += headlineHeight(head.lines.length, head.size);
      overflow = y - c.safeBottom;
      area = { x: colW + 20 * u, y: c.safeTop, w: W - colW - 20 * u - c.mx, h: c.safeBottom - c.safeTop };
    } else {
      let y = logoAndBadge(c, s, 0.28, draws) + 40 * u * k;
      const head = layoutHeadline(lines(s, ""), t.display, W - 2 * c.mx, { max: 88 * u * k, min: 46 * u, maxHeight: c.vh * 0.3, maxLines: 3 });
      const at = y;
      draws.push(() => headlineHtml(c, head, c.mx, at, W - 2 * c.mx, { bleed: true }).html);
      y += headlineHeight(head.lines.length, head.size) + 40 * u * k;
      const bottom = c.kind === "vertical" ? c.safeBottom : c.vb - c.mx * 0.8;
      area = { x: c.mx, y, w: W - 2 * c.mx, h: bottom - y };
      overflow = c.vh * 0.36 - area.h;
    }
    const rects: Rect[] = [];
    const n = shots.length;
    if (n <= 1) rects.push(area);
    else if (n === 2) {
      const half = (area.w - gap) / 2;
      rects.push({ x: area.x, y: area.y, w: half, h: area.h }, { x: area.x + half + gap, y: area.y, w: half, h: area.h });
    } else if (n === 3) {
      const big = (area.w - gap) * 0.6;
      const small = area.w - gap - big;
      const sh = (area.h - gap) / 2;
      rects.push({ x: area.x, y: area.y, w: big, h: area.h }, { x: area.x + big + gap, y: area.y, w: small, h: sh }, { x: area.x + big + gap, y: area.y + sh + gap, w: small, h: sh });
    } else {
      const hw = (area.w - gap) / 2;
      const hh = (area.h - gap) / 2;
      for (let i = 0; i < 4; i++) rects.push({ x: area.x + (i % 2) * (hw + gap), y: area.y + Math.floor(i / 2) * (hh + gap), w: hw, h: hh });
    }
    shots.forEach((use, i) => draws.push(() => tile(use, rects[i], i)));
    if (s.tag) {
      const size = 32 * u;
      draws.push(() => chipStack(c, [{ text: s.tag, icon: "none", flag: "" }], c.mx, area.y + area.h - size * 1.24 - 24 * u, { size, slot: "tag", style: { ...t.display, weight: 800 } }).html);
    }
    draws.push(() => swipeCue(c));
    return { draws, overflow };
  });
}

// ---- quote -----------------------------------------------------------------------------------

function quote(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, u } = c;
  const person = s.people[0] ?? { name: "", role: "", photo: null };
  const portrait = hasPhoto(c, person.photo) ? person.photo : hasPhoto(c, s.photo) ? s.photo : null;
  const words = s.body || s.headline.map((line) => line.text).join(" ");
  const label = s.body ? (s.eyebrow || s.headline.map((line) => line.text).join(" ")) : s.eyebrow;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, W * 0.46, c.vt + c.vh * 0.42, W * 0.78, 0.07));
    const D = portrait ? (c.wide ? c.H * 0.62 : W * (c.kind === "square" ? 0.24 : 0.3)) : 0;
    let y = logoAndBadge(c, s, c.wide ? 0.18 : 0.28, draws);
    y = (showLogo(c) ? y : c.safeTop) + 30 * u * k;
    const x = c.mx;
    const textW = c.wide && portrait ? W - D - x - 110 : W - 2 * x;
    if (label) {
      const laid = layoutHeadline([{ text: label, mark: "soft" }], t.display, textW, { max: 38 * u * k, min: 24 * u, maxHeight: 120 * u, maxLines: 2 });
      const at = y;
      draws.push(() => headlineHtml(c, laid, x, at, textW, { bleed: true, slot: s.body ? "h" : "eyebrow" }).html);
      y += headlineHeight(laid.lines.length, laid.size) + 20 * u * k;
    }
    const markSize = (c.wide ? 170 : 240) * u * k;
    const markTop = y - markSize * 0.18;
    draws.push(() => `<div style="position:absolute;left:${px(x - markSize * 0.05)};top:${px(markTop)};${fontCss({ ...t.display, caps: false }, markSize)}line-height:1;color:${t.soft}">“</div>`);
    y += markSize * 0.52;
    const nameStyle: TextStyle = { ...t.display, weight: 800 };
    const footH = portrait && !c.wide ? D + 30 * u : 140 * u;
    const bottom = c.safeBottom - footH;
    const style: TextStyle = { ...t.text, weight: 700 };
    const opts = { style, max: (c.wide ? 46 : 58) * u * k, min: 28 * u, maxLines: 7, lineHeight: 1.22 };
    const at = y;
    draws.push(() => paragraphHtml(c, words, x, at, textW, { ...opts, slot: s.body ? "body" : "h.0" }).html);
    y += paragraphHeight(words, textW, opts);
    // Who said it: portrait in the look's frame with the name beside it.
    const footTop = c.wide ? c.safeBottom - 120 * u : c.safeBottom - (portrait ? D : 110 * u);
    if (portrait) {
      if (c.wide) draws.push(() => photoFrame(c, portrait, { x: W - D - 60, y: (c.H - D) / 2, w: D, h: D }, { shape: c.frame, ring: 12 * u, ringColor: t.circle }));
      else draws.push(() => photoFrame(c, portrait, { x, y: footTop, w: D, h: D }, { shape: c.frame, ring: 10 * u, ringColor: t.circle }));
    }
    const nx = portrait && !c.wide ? x + D + 40 * u : x;
    const nw = W - nx - c.mx;
    const ny = portrait && !c.wide ? footTop + D / 2 - 50 * u : footTop;
    if (person.name) draws.push(() => paragraphHtml(c, person.name, nx, ny, nw, { style: nameStyle, max: 42 * u * k, min: 26 * u, maxLines: 2, lineHeight: 1.1, slot: "pname.0" }).html);
    if (person.role) draws.push(() => paragraphHtml(c, person.role, nx, ny + (person.name ? 50 * u * k : 0), nw, { style: { ...t.text, weight: 400, italic: true }, max: 28 * u * k, min: 20 * u, maxLines: 2, color: t.light, slot: "prole.0" }).html);
    draws.push(() => swipeCue(c));
    return { draws, overflow: y - bottom };
  });
}

// ---- date ------------------------------------------------------------------------------------

function dateLayout(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, u } = c;
  const photo = hasPhoto(c, s.photo) ? s.photo : mainPhoto(c, s);
  const frame = true;
  const day = s.stat || (s.chips.find((chip) => chip.icon === "date")?.text.match(/\d{1,2}/)?.[0] ?? "");
  const chips = s.chips.filter((chip) => !(chip.icon === "date" && !s.stat));
  fit(c, (k) => {
    const draws: Draw[] = [];
    const D = frame ? (c.wide ? c.H * 0.84 : W * (c.kind === "square" ? 0.42 : 0.52)) : 0;
    const pcx = c.wide ? W - D / 2 - 40 : W - D * 0.46;
    const pcy = c.wide ? c.H / 2 : c.vb - D * 0.46;
    draws.push(() => photoFrame(c, photo, { x: pcx - D / 2, y: pcy - D / 2, w: D, h: D }, { shape: c.frame, ring: 14 * u, ringColor: t.circle }));
    let y = logoAndBadge(c, s, c.wide ? 0.18 : 0.28, draws) + 36 * u * k;
    const x = c.mx;
    const textW = c.wide ? pcx - D / 2 - x - 40 : W - 2 * x;
    void photo;
    // The date in a white block from the edge: the day huge, the month beneath.
    if (day) {
      const style: TextStyle = { ...t.display, weight: 800 };
      const daySize = (c.wide ? 150 : 210) * u * k;
      const monthSize = (c.wide ? 30 : 38) * u * k;
      const pad = 26 * u * k;
      const inner = Math.max(textWidth(day, daySize, style), s.eyebrow ? textWidth(s.eyebrow, monthSize, { ...style, caps: true }) : 0);
      const h = daySize * 0.86 + (s.eyebrow ? monthSize * 1.4 : 0) + pad * 1.4;
      const at = y;
      draws.push(() => {
        c.taken.push({ x: 0, y: at, w: x + inner + pad, h });
        return `<div style="position:absolute;left:0;top:${px(at)};width:${px(x + inner + pad * 1.6)};height:${px(h)};background:${t.bar}"></div><div class="ln caps" data-slot="stat" style="position:absolute;left:${px(x)};top:${px(at + pad * 0.5)};${fontCss(style, daySize)}line-height:${px(daySize * 0.9)};color:${t.barInk}">${esc(capsText(day))}</div>${s.eyebrow ? `<div class="ln caps" data-slot="eyebrow" style="position:absolute;left:${px(x)};top:${px(at + pad * 0.5 + daySize * 0.9)};${fontCss({ ...style, weight: 700 }, monthSize)}line-height:1.2;color:${t.barInk}">${esc(capsText(s.eyebrow))}</div>` : ""}`;
      });
      y += h + 36 * u * k;
    }
    const regionBottom = c.wide ? c.safeBottom - (s.cta ? 70 * u : 0) : pcy - D / 2 - 24 * u;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 66 : 80) * u * k, min: 40 * u, maxHeight: Math.max(60, (!c.wide ? Math.max(regionBottom, c.vt + c.vh * 0.62) : c.safeBottom) - y - 40 * u), maxLines: 4 });
    const headTop = y;
    draws.push(() => headlineHtml(c, head, x, headTop, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size);
    const circle = !c.wide ? { cx: pcx, cy: pcy, r: D / 2 + 14 * u } : null;
    const ctaH = s.cta ? ctaHeight(36 * u * k) : 0;
    if (chips.length) {
      const chipStyle: TextStyle = { ...t.display, weight: 700 };
      let size = 40 * u * k;
      const at = y + 30 * u * k;
      for (let pass = 0; pass < 3; pass++) size = chipSize(chips, chipStyle, c.wide ? textW : roomBeside(c, x, at, at + chipStackHeight(chips.length, size), circle, 20 * u), 40 * u * k, 22 * u);
      const chosen = size;
      draws.push(() => chipStack(c, chips, x, at, { size: chosen, style: chipStyle }).html);
      y = at + chipStackHeight(chips.length, size);
    }
    if (s.cta) draws.push(() => ctaBox(c, s.cta, x, c.safeBottom - ctaH, 36 * u * k, c.wide ? textW : W * 0.5).html);
    draws.push(() => swipeCue(c));
    return { draws, overflow: y + 20 * u - (s.cta ? c.safeBottom - ctaH : c.safeBottom) };
  });
}

// ---- poster ----------------------------------------------------------------------------------

function poster(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const found = mainPhoto(c, s);
  // As a cover, the photo shows as much of itself as the canvas allows: no zoom, the subject kept in frame.
  const photo = found && s.cover ? { ...found, zoom: 1 } : found;
  const cover = !!s.cover;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => photoFrame(c, photo, { x: 0, y: 0, w: W, h: H }));
    // The logo sits on a small plate so it reads on any photo.
    if (showLogo(c)) draws.push(() => logoPlate(c, c.mx, c.safeTop, c.wide ? 0.17 : 0.26).html);
    const x = c.mx;
    const panelW = c.wide ? W * 0.52 : W;
    const textW = panelW - x - (c.wide ? 40 * u : x);
    const chipStyle: TextStyle = { ...t.display, weight: 700 };
    const chipSizeHere = s.chips.length ? chipSize(s.chips, chipStyle, textW, 38 * u * k, 22 * u) : 0;
    const chipsH = s.chips.length ? chipStackHeight(s.chips.length, chipSizeHere) + 24 * u : 0;
    const ctaH = s.cta ? ctaHeight(36 * u * k) + 22 * u : 0;
    const subStyle: TextStyle = { ...t.display, weight: 500, italic: true };
    const subH = s.subtitle ? paragraphHeight(s.subtitle, textW, { style: subStyle, max: 30 * u * k, min: 20 * u, maxLines: 2, lineHeight: 1.22 }) + 18 * u : 0;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 72 : cover ? 76 : 86) * u * k, min: 44 * u, maxHeight: c.vh * (cover ? 0.26 : 0.34), maxLines: 4 });
    const headH = headlineHeight(head.lines.length, head.size);
    const padTop = 44 * u * k;
    const panelH = padTop + headH + subH + chipsH + ctaH + (c.kind === "vertical" ? H - c.safeBottom : 48 * u);
    const panelTop = c.wide ? 0 : H - panelH;
    const panelX = c.wide ? 0 : 0;
    if (cover) {
      // A cover keeps the photo in view: the words sit on a gradient that fades up into it.
      // The wash stays light so the photo reads: clear above the words, about half-strength behind
      // the headline (which sits on its own bars), deeper only at the very foot.
      const fade = Math.min(H * 0.28, panelH * 0.7);
      draws.push(() =>
        c.wide
          ? `<div style="position:absolute;left:0;top:0;width:${px(panelW + 160 * u)};height:${px(H)};background:linear-gradient(90deg,${t.bg}b3 ${px(panelW * 0.55)},${t.bg}66 ${px(panelW * 0.85)},${t.bg}00)"></div>`
          : `<div style="position:absolute;left:0;top:${px(panelTop - fade)};width:${px(W)};height:${px(H - panelTop + fade)};background:linear-gradient(180deg,${t.bg}00,${t.bg}73 ${px(fade)},${t.bg}a6 ${px(fade + (H - panelTop) * 0.5)},${t.bg}cc)"></div>`,
      );
    } else {
      draws.push(() => `<div style="position:absolute;left:${px(panelX)};top:${px(panelTop)};width:${px(panelW)};height:${px(H - panelTop)};background:${t.bg};${c.wide ? `border-top-right-radius:0;` : `border-top-right-radius:${px(c.frame === "rounded" || c.frame === "circle" ? 60 * u : 0)};`}"></div>`);
      if (c.wide) draws.push(() => `<div style="position:absolute;left:${px(panelW - 1)};top:0;width:${px(80 * u)};height:${px(H)};background:linear-gradient(90deg,${t.bg},${t.bg}00)"></div>`);
    }
    let y = c.wide ? Math.max(c.safeTop + logoBox(c, 0.17).h + 40 * u * k, (H - (headH + subH + chipsH + ctaH)) / 2) : panelTop + padTop;
    const headTop = y;
    draws.push(() => headlineHtml(c, head, x, headTop, textW, { bleed: true }).html);
    y += headH;
    if (s.subtitle) {
      const at = y + 18 * u;
      draws.push(() => paragraphHtml(c, s.subtitle, x, at, textW, { style: subStyle, max: 30 * u * k, min: 20 * u, maxLines: 2, lineHeight: 1.22, slot: "subtitle" }).html);
      y += subH;
    }
    if (s.chips.length) {
      const at = y + 24 * u;
      draws.push(() => chipStack(c, s.chips, x, at, { size: chipSizeHere, style: chipStyle }).html);
      y += chipsH;
    }
    if (s.cta) {
      const at = y + 22 * u;
      draws.push(() => ctaBox(c, s.cta, x, at, 36 * u * k, textW).html);
      y += ctaH;
    }
    draws.push(() => swipeCue(c));
    return { draws, overflow: c.wide ? y - c.safeBottom : panelH - c.vh * 0.62 };
  });
}

// ---- steps -----------------------------------------------------------------------------------

function steps(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, u } = c;
  const groups = s.groups.filter((group) => group.label || group.items.length).slice(0, 5);
  const photo = hasPhoto(c, s.photo) ? s.photo : null;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, W * 0.5, c.vt + c.vh * 0.5, W * 0.7, 0.06));
    let y = logoAndBadge(c, s, c.wide ? 0.18 : 0.28, draws);
    y = (showLogo(c) ? y : c.safeTop) + 36 * u * k;
    const x = c.mx;
    const D = photo ? (c.wide ? c.H * 0.46 : W * 0.26) : 0;
    const textW = (c.wide ? W * 0.5 : W - x) - x - (photo ? D + 40 * u : 0);
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 66 : 78) * u * k, min: 40 * u, maxHeight: c.vh * 0.24, maxLines: 2 });
    const at = y;
    draws.push(() => headlineHtml(c, head, x, at, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size) + 40 * u * k;
    if (photo) draws.push(() => photoFrame(c, photo, { x: W - D - c.mx * 0.6, y: c.wide ? c.safeTop : c.safeTop - 10 * u, w: D, h: D }, { shape: c.frame, ring: 10 * u, ringColor: t.circle }));
    // Numbered steps down the left, joined by a thin line; each number on a disc in the bar colour.
    const listX = x;
    const listW = c.wide ? W - x - c.mx - (photo ? D + 40 * u : 0) : W - 2 * x - (photo && y < c.safeTop + D ? D : 0);
    // The list grows to fill the room it has, so three steps do not huddle at the top.
    const room = c.safeBottom - y;
    const g = Math.min(c.wide ? 1.15 : 1.7, Math.max(1, room / (groups.length * 150 * u))) * k;
    const disc = 64 * u * g;
    const gapRow = 30 * u * g;
    const labelStyle: TextStyle = { ...t.display, weight: 800 };
    const noteStyle: TextStyle = { ...t.text, weight: 500 };
    const rows = groups.map((group) => {
      const labelH = group.label ? paragraphHeight(group.label, listW - disc - 28 * u, { style: labelStyle, max: 40 * u * g, min: 24 * u, maxLines: 2, lineHeight: 1.12 }) : 0;
      const note = group.items[0] ?? "";
      const noteH = note ? paragraphHeight(note, listW - disc - 28 * u, { style: noteStyle, max: 30 * u * g, min: 20 * u, maxLines: 2, lineHeight: 1.25 }) : 0;
      return { group, note, labelH, noteH, h: Math.max(disc, labelH + (note ? noteH + 8 * u : 0)) };
    });
    const total = rows.reduce((sum, row) => sum + row.h, 0) + Math.max(0, rows.length - 1) * gapRow;
    const startY = y;
    if (rows.length > 1) draws.push(() => `<div style="position:absolute;left:${px(listX + disc / 2 - 2 * u)};top:${px(startY + disc / 2)};width:${px(4 * u)};height:${px(total - disc)};background:${t.ink};opacity:.35"></div>`);
    rows.forEach((row, i) => {
      const top = y;
      draws.push(() => `<div style="position:absolute;left:${px(listX)};top:${px(top)};width:${px(disc)};height:${px(disc)};border-radius:50%;background:${t.bar};color:${t.barInk};display:flex;align-items:center;justify-content:center;${fontCss(labelStyle, disc * 0.48)}">${i + 1}</div>`);
      const textTop = row.note ? top + disc * 0.08 : top + (disc - row.labelH) / 2;
      if (row.group.label) draws.push(() => paragraphHtml(c, row.group.label, listX + disc + 28 * u, textTop, listW - disc - 28 * u, { style: labelStyle, max: 40 * u * g, min: 24 * u, maxLines: 2, lineHeight: 1.12, slot: `glabel.${i}` }).html);
      if (row.note) draws.push(() => paragraphHtml(c, row.note, listX + disc + 28 * u, top + disc * 0.08 + row.labelH + 8 * u, listW - disc - 28 * u, { style: noteStyle, max: 30 * u * g, min: 20 * u, maxLines: 2, lineHeight: 1.25, color: t.light, slot: `gitem.${i}.0` }).html);
      y += row.h + gapRow;
    });
    y -= gapRow;
    draws.push(() => swipeCue(c));
    return { draws, overflow: y - c.safeBottom };
  });
}

// ---- counter ---------------------------------------------------------------------------------

function counter(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, u } = c;
  const figures = s.groups.filter((group) => group.label).slice(0, 4);
  const photo = hasPhoto(c, s.photo) ? s.photo : null;
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => watermark(c, -W * 0.1, c.vt + c.vh * 0.3, W * 0.7, 0.06));
    let y = logoAndBadge(c, s, c.wide ? 0.18 : 0.28, draws);
    y = (showLogo(c) ? y : c.safeTop) + 36 * u * k;
    const x = c.mx;
    const D = photo ? (c.wide ? c.H * 0.5 : W * 0.3) : 0;
    const textW = (c.wide ? W * 0.52 : W - x) - x - (photo ? D + 30 * u : 0);
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 62 : 78) * u * k, min: 40 * u, maxHeight: c.vh * 0.26, maxLines: 3 });
    const at = y;
    draws.push(() => headlineHtml(c, head, x, at, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size) + 44 * u * k;
    if (photo) draws.push(() => photoFrame(c, photo, { x: W - D - c.mx * 0.7, y: c.safeTop + (c.wide ? 0 : 10 * u), w: D, h: D }, { shape: c.frame, ring: 10 * u, ringColor: t.circle }));
    // Figures in a grid of tiles in the soft colour: the number big, its meaning small beneath.
    const cols = c.wide ? figures.length : figures.length === 1 ? 1 : 2;
    const gap = 18 * u;
    const gridW = W - 2 * x;
    const tileW = (gridW - gap * (cols - 1)) / cols;
    const numStyle: TextStyle = { ...t.display, weight: 800 };
    const capStyle: TextStyle = { ...t.display, weight: 600 };
    const numSize = Math.min((cols >= 3 ? 76 : 120) * u * k, ...figures.map((f) => ((tileW - 40 * u) / Math.max(1, textWidth(f.label, 100, numStyle))) * 100));
    const capSize = (cols >= 3 ? 24 : 28) * u * k;
    const rowsN = Math.ceil(figures.length / cols);
    const bodyRoom = s.body ? 120 * u : 0;
    const tileH = c.wide ? numSize * 1.1 + capSize * 2.9 + 36 * u : Math.min(Math.max(numSize * 1.1 + capSize * 2.9 + 36 * u, (c.safeBottom - y - bodyRoom - (rowsN - 1) * gap) / rowsN), tileW * 0.9);
    figures.forEach((f, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const tx = x + col * (tileW + gap);
      const ty = y + row * (tileH + gap);
      const caption = f.items[0] ?? "";
      draws.push(() => {
        c.taken.push({ x: tx, y: ty, w: tileW, h: tileH });
        return `<div style="position:absolute;left:${px(tx)};top:${px(ty)};width:${px(tileW)};height:${px(tileH)};background:${t.soft};border-radius:${px(c.frame === "leaf" ? 50 * u : c.frame === "arch" ? tileW * 0.18 : 22 * u)} ${px(c.frame === "leaf" ? 0 : c.frame === "arch" ? tileW * 0.18 : 22 * u)} ${px(c.frame === "leaf" ? 50 * u : 22 * u)} ${px(c.frame === "leaf" ? 0 : 22 * u)};padding:${px(18 * u)} ${px(20 * u)};color:${t.softInk};display:flex;flex-direction:column;justify-content:center"><div class="ln caps" data-slot="glabel.${i}" style="${fontCss(numStyle, numSize)}line-height:1.1">${esc(capsText(f.label))}</div><div data-slot="gitem.${i}.0" style="${fontCss(capStyle, capSize)}line-height:1.25;margin-top:${px(8 * u)};opacity:.9">${esc(caption)}</div></div>`;
      });
    });
    y += rowsN * tileH + (rowsN - 1) * gap;
    if (s.body) {
      const style: TextStyle = { ...t.text, weight: 500 };
      const at2 = y + 30 * u;
      draws.push(() => paragraphHtml(c, s.body, x, at2, gridW, { style, max: 30 * u * k, min: 20 * u, maxLines: 3, slot: "body" }).html);
      y = at2 + paragraphHeight(s.body, gridW, { style, max: 30 * u * k, min: 20 * u, maxLines: 3 });
    }
    draws.push(() => swipeCue(c));
    return { draws, overflow: Math.max(y - c.safeBottom, 2 - figures.length) };
  });
}

// ---- ribbon ----------------------------------------------------------------------------------

function ribbon(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, H, u } = c;
  const photo = mainPhoto(c, s);
  fit(c, (k) => {
    const draws: Draw[] = [];
    draws.push(() => photoFrame(c, photo, { x: 0, y: 0, w: W, h: H }));
    draws.push(() => `<div style="position:absolute;inset:0;background:linear-gradient(180deg,${t.bg}66,${t.bg}00 30%,${t.bg}00 60%,${t.bg}99)"></div>`);
    if (showLogo(c)) draws.push(() => logoPlate(c, c.mx, c.safeTop, c.wide ? 0.17 : 0.26).html);
    // The band: a tilted strip in the bar colour with the headline set along it.
    const angle = c.wide ? -5 : -7;
    const head = layoutHeadline(lines(s, ""), { ...t.display, weight: 800 }, W * 0.9, { max: (c.wide ? 70 : 92) * u * k, min: 44 * u, maxHeight: c.vh * 0.36, maxLines: 3 });
    const bandH = headlineHeight(head.lines.length, head.size) + 56 * u;
    const cy = c.vt + c.vh * (c.wide ? 0.5 : 0.52);
    const bandTop = cy - bandH / 2;
    const bandW = W * 1.3;
    draws.push(() => {
      c.taken.push({ x: 0, y: bandTop - 40 * u, w: W, h: bandH + 80 * u });
      const rows = head.lines.map((line, i) => `<div class="ln caps" data-slot="h.${line.source}" style="${fontCss({ ...t.display, weight: 800 }, head.size)}height:${px(head.size)};line-height:${px(head.size)};color:${line.mark === "none" ? t.barInk : t.softInk};${line.mark !== "none" ? `background:${t.soft};padding:0 ${px(head.size * 0.24)};` : ""}${i ? `margin-top:${px(head.size * 0.1)};` : ""}">${esc(capsText(line.text))}</div>`).join("");
      return `<div style="position:absolute;left:${px((W - bandW) / 2)};top:${px(bandTop)};width:${px(bandW)};height:${px(bandH)};background:${t.bar};transform:rotate(${angle}deg);box-shadow:0 ${px(20 * u)} ${px(50 * u)} ${t.bg}66"><div style="position:absolute;left:${px((bandW - W) / 2 + c.mx)};top:${px(28 * u)}">${rows}</div></div>`;
    });
    let y = bandTop + bandH + 60 * u;
    const x = c.mx;
    if (s.eyebrow) {
      // The band rises to the right, so the label sits above its left end.
      const at = bandTop - bandH * 0.1 - 34 * u * k * 1.3 - 40 * u;
      draws.push(() => chipStack(c, [{ text: s.eyebrow, icon: "none", flag: "" }], x, at, { size: 30 * u * k, style: { ...t.display, weight: 700 }, slot: "eyebrow", box: t.bg, ink: t.ink }).html);
    }
    const ctaH = s.cta ? ctaHeight(36 * u * k) : 0;
    if (s.chips.length) {
      const chipStyle: TextStyle = { ...t.display, weight: 700 };
      const size = chipSize(s.chips, chipStyle, W * 0.6, 40 * u * k, 22 * u);
      const at = c.safeBottom - (ctaH ? ctaH + 22 * u : 0) - chipStackHeight(s.chips.length, size);
      draws.push(() => chipStack(c, s.chips, x, at, { size, style: chipStyle }).html);
      y = Math.max(y, at);
      if (at < bandTop + bandH + 20 * u) y = c.safeBottom + 1;
    }
    if (s.cta) draws.push(() => ctaBox(c, s.cta, x, c.safeBottom - ctaH, 36 * u * k, W * 0.7).html);
    draws.push(() => swipeCue(c));
    return { draws, overflow: y - c.safeBottom };
  });
}

// ---- podium ----------------------------------------------------------------------------------

function podium(c: Canvas, s: SlideSpec) {
  const t = c.theme;
  const { W, u } = c;
  const people = s.people.filter((p) => p.name || hasPhoto(c, p.photo)).slice(0, 3);
  const group = hasPhoto(c, s.photo) ? s.photo : null;
  fit(c, (k) => {
    const draws: Draw[] = [];
    if (group) {
      draws.push(() => photoFrame(c, group, { x: 0, y: 0, w: W, h: c.H }));
      draws.push(() => `<div style="position:absolute;inset:0;background:${t.bg}d9"></div>`);
    } else draws.push(() => watermark(c, W * 0.2, c.vt + c.vh * 0.1, W * 0.9, 0.06));
    let y = logoAndBadge(c, s, c.wide ? 0.18 : 0.28, draws);
    y = (showLogo(c) ? y : c.safeTop) + 36 * u * k;
    const x = c.mx;
    const textW = W - 2 * x;
    const head = layoutHeadline(lines(s, ""), t.display, textW, { max: (c.wide ? 62 : 80) * u * k, min: 40 * u, maxHeight: c.vh * 0.24, maxLines: 2, });
    const at = y;
    draws.push(() => headlineHtml(c, head, x, at, textW, { bleed: true }).html);
    y += headlineHeight(head.lines.length, head.size) + 40 * u * k;
    const n = Math.max(1, people.length);
    const gap = 24 * u;
    const colW = (W - 2 * x - gap * (n - 1)) / n;
    const nameSize = (n === 3 ? 30 : 36) * u * k;
    const roleSize = 24 * u * k;
    const below = nameSize * 2.4 + roleSize * 1.6 + 30 * u;
    const avail = c.safeBottom - y - below;
    const D = Math.min(colW * 0.92, avail, c.wide ? c.H * 0.5 : W * 0.4);
    const nameStyle: TextStyle = { ...t.display, weight: 800 };
    people.forEach((person, i) => {
      const cx = x + colW * i + gap * i + colW / 2;
      // The middle person stands a little higher, like a podium.
      const lift = n === 3 && i === 1 ? 30 * u : 0;
      const top = y + (avail - D) / 2 - lift;
      if (person.photo) draws.push(() => photoFrame(c, person.photo, { x: cx - D / 2, y: top, w: D, h: D }, { shape: c.frame, ring: 10 * u, ringColor: t.circle }));
      const ny = top + D + 16 * u;
      if (person.name) draws.push(() => nameTag(c, person.name, cx, ny, { maxWidth: colW, size: nameSize, caps: true, tone: "bar", slot: `pname.${i}` }).html);
      if (person.role) draws.push(() => paragraphHtml(c, person.role, cx - colW / 2, ny + nameTagHeight(c, person.name || " ", nameSize, colW) + 10 * u, colW, { style: { ...t.display, weight: 600 }, max: roleSize, min: 18 * u, maxLines: 2, align: "center", lineHeight: 1.2, slot: `prole.${i}` }).html);
    });
    draws.push(() => swipeCue(c));
    return { draws, overflow: Math.max(0, 150 * u - D) };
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
  split,
  collage,
  quote,
  date: dateLayout,
  poster,
  steps,
  counter,
  ribbon,
  podium,
};
