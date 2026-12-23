"use client";

import * as React from "react";
import type { Visual } from "@/lib/types";
import { buildVisualDocument, type VisualFonts } from "@/lib/visual-doc";
import { cn } from "@/lib/cn";

export interface VisualFrameHandle {
  /** Renders the visual at its native pixel size and returns a PNG. */
  toPng: () => Promise<Blob>;
  /** Current markup of an HTML layout (after any inline text edits). */
  currentHtml: () => string | null;
}

interface Props {
  visual: Pick<Visual, "kind" | "width" | "height" | "html" | "image_url">;
  fonts: VisualFonts;
  /** Lets the user click into the layout and retype its text. */
  editable?: boolean;
  className?: string;
  rounded?: string;
}

const fontData = new Map<string, Promise<string>>();

function asDataUrl(url: string): Promise<string> {
  let pending = fontData.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((response) => response.blob())
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          }),
      );
    fontData.set(url, pending);
  }
  return pending;
}

/** Whether any character of the text falls inside a CSS unicode-range such as "U+0000-00FF, U+0131". */
function rangeCovers(range: string, codes: Set<number>): boolean {
  for (const part of range.split(",")) {
    const match = part.trim().match(/^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/i);
    if (!match) return true;
    const low = parseInt(match[1].replace(/\?/g, "0"), 16);
    const high = match[2] ? parseInt(match[2], 16) : parseInt(match[1].replace(/\?/g, "F"), 16);
    for (const code of codes) if (code >= low && code <= high) return true;
  }
  return false;
}

/**
 * The @font-face rules the layout actually uses, with the font files inlined. The export library
 * cannot work this out for a document inside a frame, so it is handed the result.
 */
const faceKey = (family: string, weight: string, style: string, range: string) =>
  `${family.replace(/["']/g, "").trim().toLowerCase()}|${weight.trim() || "400"}|${style.trim() || "normal"}|${range.replace(/\s+/g, "").toUpperCase()}`;

async function embeddedFontCss(doc: Document): Promise<string> {
  const codes = new Set<number>();
  for (const char of doc.body.textContent ?? "") codes.add(char.codePointAt(0)!);
  // Only the faces the layout actually uses have been loaded by the frame; the rest (other
  // weights and styles of the same families) would only make the export slower.
  const loaded = new Set<string>();
  try {
    doc.fonts?.forEach((face) => {
      if (face.status === "loaded") loaded.add(faceKey(face.family, face.weight, face.style, face.unicodeRange === "U+0-10FFFF" ? "" : face.unicodeRange));
    });
  } catch {
    // Without the font loading API every matching face is embedded, as before.
  }
  const candidates: { css: string; base: string; key: string }[] = [];
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (rule.type !== 5) continue; // CSSRule.FONT_FACE_RULE
      const style = (rule as CSSFontFaceRule).style;
      const range = style.getPropertyValue("unicode-range");
      if (range && !rangeCovers(range, codes)) continue;
      candidates.push({ css: rule.cssText, base: sheet.href ?? doc.baseURI, key: faceKey(style.getPropertyValue("font-family"), style.getPropertyValue("font-weight"), style.getPropertyValue("font-style"), range) });
    }
  }
  // Keep to the loaded faces only when every one of them can be found among the rules; if the
  // browser names them differently, embedding everything is the safe choice.
  const keys = new Set(candidates.map((item) => item.key));
  const filter = loaded.size > 0 && [...loaded].every((key) => keys.has(key));
  const blocks: string[] = [];
  for (const item of candidates) {
    if (filter && !loaded.has(item.key)) continue;
    let css = item.css;
    for (const match of Array.from(css.matchAll(/url\((["']?)([^"')]+)\1\)/g))) {
      if (match[2].startsWith("data:")) continue;
      try {
        css = css.replace(match[0], `url(${await asDataUrl(new URL(match[2], item.base).href)})`);
      } catch {
        // A font that cannot be fetched falls back to the next family in the stack.
      }
    }
    blocks.push(css);
  }
  return blocks.join("\n");
}

/**
 * Text editing mode: every element that directly holds text becomes editable as plain text.
 * Editing a whole document freely lets a stray keystroke merge blocks or delete a photo; this
 * keeps the layout intact and only lets the words change.
 */
function setEditable(doc: Document, on: boolean) {
  doc.querySelectorAll("style[data-edit-style]").forEach((node) => node.remove());
  doc.body?.querySelectorAll("[contenteditable]").forEach((node) => node.removeAttribute("contenteditable"));
  if (!on || !doc.body) return;
  const style = doc.createElement("style");
  style.setAttribute("data-edit-style", "");
  style.textContent = "[contenteditable]{outline:3px dashed rgba(130,87,245,.55);outline-offset:6px;border-radius:4px;cursor:text}[contenteditable]:focus{outline-style:solid;outline-color:#8257f5}";
  doc.head.appendChild(style);
  for (const element of Array.from(doc.body.querySelectorAll<HTMLElement>("*"))) {
    if (element.tagName === "STYLE" || element.tagName === "SCRIPT") continue;
    const holdsText = Array.from(element.childNodes).some((node) => node.nodeType === 3 && node.textContent?.trim());
    if (holdsText) element.setAttribute("contenteditable", "plaintext-only");
  }
}

/**
 * Photo editing: a marked photo can be dragged inside its frame and zoomed with the wheel. The
 * image's offset and size are changed in place; the server reads the new crop back from them.
 */
function setPhotoEditing(doc: Document, on: boolean, scale: () => number): () => void {
  const photos = Array.from(doc.querySelectorAll<HTMLImageElement>("img[data-photo]"));
  if (!on || !photos.length) return () => {};
  const stops: (() => void)[] = [];
  for (const img of photos) {
    const frame = (img.getAttribute("data-frame") ?? "").match(/^(\d+)x(\d+)$/);
    if (!frame) continue;
    const fw = Number(frame[1]);
    const fh = Number(frame[2]);
    const baseW = parseFloat(img.style.width) / Number(img.getAttribute("data-zoom") || 1);
    const baseH = parseFloat(img.style.height) / Number(img.getAttribute("data-zoom") || 1);
    img.style.cursor = "grab";
    img.title = "Drag to move the photo, scroll to zoom";
    const clamp = () => {
      const w = parseFloat(img.style.width);
      const h = parseFloat(img.style.height);
      img.style.left = `${Math.min(0, Math.max(fw - w, parseFloat(img.style.left)))}px`;
      img.style.top = `${Math.min(0, Math.max(fh - h, parseFloat(img.style.top)))}px`;
    };
    let drag: { x: number; y: number; left: number; top: number } | null = null;
    const down = (event: PointerEvent) => {
      event.preventDefault();
      drag = { x: event.clientX, y: event.clientY, left: parseFloat(img.style.left), top: parseFloat(img.style.top) };
      img.setPointerCapture(event.pointerId);
      img.style.cursor = "grabbing";
    };
    const move = (event: PointerEvent) => {
      if (!drag) return;
      const k = scale() || 1;
      img.style.left = `${drag.left + (event.clientX - drag.x) / k}px`;
      img.style.top = `${drag.top + (event.clientY - drag.y) / k}px`;
      clamp();
    };
    const up = () => {
      drag = null;
      img.style.cursor = "grab";
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = Number(img.getAttribute("data-zoom") || 1);
      const next = Math.max(1, Math.min(3, current * (event.deltaY < 0 ? 1.06 : 1 / 1.06)));
      if (next === current) return;
      // Zoom about the pointer, so the detail under it stays put.
      const rect = img.getBoundingClientRect();
      const k = scale() || 1;
      const px = (event.clientX - rect.left) / k;
      const py = (event.clientY - rect.top) / k;
      const ratio = next / current;
      img.style.left = `${parseFloat(img.style.left) - px * (ratio - 1)}px`;
      img.style.top = `${parseFloat(img.style.top) - py * (ratio - 1)}px`;
      img.style.width = `${baseW * next}px`;
      img.style.height = `${baseH * next}px`;
      img.setAttribute("data-zoom", next.toFixed(3));
      clamp();
    };
    img.addEventListener("pointerdown", down);
    img.addEventListener("pointermove", move);
    img.addEventListener("pointerup", up);
    img.addEventListener("pointercancel", up);
    img.addEventListener("wheel", wheel, { passive: false });
    stops.push(() => {
      img.removeEventListener("pointerdown", down);
      img.removeEventListener("pointermove", move);
      img.removeEventListener("pointerup", up);
      img.removeEventListener("pointercancel", up);
      img.removeEventListener("wheel", wheel);
      img.style.cursor = "";
      img.removeAttribute("title");
    });
  }
  // Photos sit under text in the layouts; while editing they must take the pointer.
  const style = doc.createElement("style");
  style.setAttribute("data-photo-edit-style", "");
  style.textContent = "img[data-photo]{pointer-events:auto;touch-action:none}img[data-photo]:hover{outline:3px dashed rgba(130,87,245,.55);outline-offset:-3px}";
  doc.head.appendChild(style);
  stops.push(() => style.remove());
  return () => stops.forEach((stop) => stop());
}

/**
 * Block editing: every text block (headline, subtitle, chips, call to action...) can be dragged to
 * another place, snapping to the canvas centre, the margins and the other blocks, like a design
 * tool's smart guides; and every piece of text gets a small × that removes it.
 */
function setBlockEditing(doc: Document, on: boolean, scale: () => number, size: { width: number; height: number }): () => void {
  if (!on || !doc.body) return () => {};
  const blocks = Array.from(doc.querySelectorAll<HTMLElement>("[data-block]"));
  const stops: (() => void)[] = [];
  const style = doc.createElement("style");
  style.setAttribute("data-block-edit-style", "");
  style.textContent = `
[data-block]{outline:1.5px dashed rgba(130,87,245,.35);outline-offset:8px;border-radius:4px}
[data-block]:hover{outline-color:rgba(130,87,245,.9)}
.sc-handle{position:absolute;left:-30px;top:-2px;width:22px;height:22px;border-radius:999px;background:#8257f5;color:#fff;display:flex;align-items:center;justify-content:center;cursor:grab;font-size:13px;line-height:1;box-shadow:0 2px 8px rgba(0,0,0,.25);z-index:50;user-select:none}
.sc-handle:active{cursor:grabbing}
.sc-remove{position:absolute;right:-26px;top:-10px;width:20px;height:20px;border-radius:999px;background:#fff;color:#c0392b;border:1.5px solid #c0392b;display:none;align-items:center;justify-content:center;cursor:pointer;font-size:14px;line-height:1;font-family:sans-serif;z-index:60;user-select:none}
[data-slot]{position:relative}
[data-slot]:hover>.sc-remove{display:flex}
.sc-guide{position:absolute;background:#ff2d78;pointer-events:none;z-index:40}
.sc-guide.v{width:2px;top:0;height:${size.height}px}
.sc-guide.h{height:2px;left:0;width:${size.width}px}
.sc-tip{position:absolute;background:#111;color:#fff;font:12px/1 sans-serif;padding:4px 7px;border-radius:6px;pointer-events:none;z-index:70;white-space:nowrap}`;
  doc.head.appendChild(style);
  stops.push(() => style.remove());

  // Remove buttons on every text element.
  for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>("[data-slot]"))) {
    if (el.tagName === "IMG") continue;
    const x = doc.createElement("span");
    x.className = "sc-remove";
    x.textContent = "×";
    x.title = "Remove this text";
    x.setAttribute("contenteditable", "false");
    const onClick = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      // A headline line stands alone; a slot with several lines (a paragraph) goes as a whole.
      const slot = el.getAttribute("data-slot")!;
      doc.body.querySelectorAll(`[data-slot="${slot}"]`).forEach((node) => node.remove());
    };
    x.addEventListener("mousedown", (event) => event.stopPropagation());
    x.addEventListener("click", onClick);
    el.appendChild(x);
    stops.push(() => x.remove());
  }

  // Drag handles and smart guides on blocks.
  const guides: HTMLElement[] = [];
  const clearGuides = () => {
    guides.forEach((g) => g.remove());
    guides.length = 0;
  };
  const guide = (kind: "v" | "h", at: number) => {
    const g = doc.createElement("div");
    g.className = `sc-guide ${kind}`;
    if (kind === "v") g.style.left = `${at - 1}px`;
    else g.style.top = `${at - 1}px`;
    doc.body.appendChild(g);
    guides.push(g);
  };
  const tip = doc.createElement("div");
  tip.className = "sc-tip";
  tip.style.display = "none";
  doc.body.appendChild(tip);
  stops.push(() => tip.remove());
  const SNAP = 10;
  for (const block of blocks) {
    const handle = doc.createElement("span");
    handle.className = "sc-handle";
    handle.textContent = "✥";
    handle.title = "Drag to move this block";
    handle.setAttribute("contenteditable", "false");
    block.appendChild(handle);
    stops.push(() => handle.remove());
    let drag: { x: number; y: number; left: number; top: number; w: number; h: number } | null = null;
    const rectOf = (el: HTMLElement) => {
      // The block's real extent is its visible children (its wrapper may span the canvas).
      const kids = Array.from(el.querySelectorAll<HTMLElement>("[data-slot]")).filter((k) => k.offsetWidth > 0);
      const list = kids.length ? kids : [el];
      const k = scale() || 1;
      const base = doc.body.getBoundingClientRect();
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      for (const kid of list) {
        const rr = kid.getBoundingClientRect();
        l = Math.min(l, (rr.left - base.left) / k);
        t = Math.min(t, (rr.top - base.top) / k);
        r = Math.max(r, (rr.right - base.left) / k);
        b = Math.max(b, (rr.bottom - base.top) / k);
      }
      return { l, t, r, b, cx: (l + r) / 2, cy: (t + b) / 2 };
    };
    const down = (event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const box = rectOf(block);
      drag = { x: event.clientX, y: event.clientY, left: parseFloat(block.style.left), top: parseFloat(block.style.top), w: box.r - box.l, h: box.b - box.t };
      handle.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!drag) return;
      const k = scale() || 1;
      let left = drag.left + (event.clientX - drag.x) / k;
      let top = drag.top + (event.clientY - drag.y) / k;
      block.style.left = `${left}px`;
      block.style.top = `${top}px`;
      // Snap: the block's edges and centre against the canvas centre, the margins and other blocks.
      const me = rectOf(block);
      const margin = Math.round(size.width * 0.06);
      const xs = [size.width / 2, margin, size.width - margin];
      const ys = [size.height / 2, margin, size.height - margin];
      for (const other of blocks) {
        if (other === block) continue;
        const o = rectOf(other);
        xs.push(o.l, o.r, o.cx);
        ys.push(o.t, o.b, o.cy);
      }
      clearGuides();
      let snappedX: number | null = null;
      let snappedY: number | null = null;
      for (const edge of [me.l, me.cx, me.r]) {
        const hit = xs.find((x) => Math.abs(x - edge) <= SNAP);
        if (hit != null && snappedX == null) {
          left += hit - edge;
          snappedX = hit;
        }
      }
      for (const edge of [me.t, me.cy, me.b]) {
        const hit = ys.find((y) => Math.abs(y - edge) <= SNAP);
        if (hit != null && snappedY == null) {
          top += hit - edge;
          snappedY = hit;
        }
      }
      // A block never leaves the canvas: at least a sliver of it stays in view on every side.
      const after = rectOf(block);
      const keep = 24;
      if (after.r < keep) left += keep - after.r;
      if (after.l > size.width - keep) left -= after.l - (size.width - keep);
      if (after.b < keep) top += keep - after.b;
      if (after.t > size.height - keep) top -= after.t - (size.height - keep);
      block.style.left = `${left}px`;
      block.style.top = `${top}px`;
      if (snappedX != null) guide("v", snappedX);
      if (snappedY != null) guide("h", snappedY);
      const now = rectOf(block);
      const label: string[] = [];
      if (snappedX != null && Math.abs(snappedX - size.width / 2) < 1) label.push("centred");
      label.push(`${Math.round(now.l)}, ${Math.round(now.t)}`);
      tip.textContent = label.join(" · ");
      tip.style.display = "block";
      tip.style.left = `${now.l}px`;
      tip.style.top = `${Math.max(4, now.t - 30)}px`;
    };
    const up = () => {
      drag = null;
      clearGuides();
      tip.style.display = "none";
    };
    handle.addEventListener("pointerdown", down);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
    stops.push(() => {
      handle.removeEventListener("pointerdown", down);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    });
  }
  stops.push(clearGuides);
  return () => stops.forEach((stop) => stop());
}

function cleanHtml(doc: Document): string {
  const copy = doc.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[contenteditable]").forEach((node) => node.removeAttribute("contenteditable"));
  copy.querySelectorAll("img[data-photo]").forEach((node) => {
    node.removeAttribute("title");
    (node as HTMLElement).style.cursor = "";
  });
  copy.querySelectorAll(".sc-handle,.sc-remove,.sc-guide,.sc-tip").forEach((node) => node.remove());
  return copy.innerHTML;
}

async function waitForAssets(doc: Document) {
  try {
    await doc.fonts?.ready;
  } catch {
    // Fonts API unavailable: carry on with whatever has loaded.
  }
  await Promise.all(
    Array.from(doc.images).map((image) =>
      image.complete ? Promise.resolve() : new Promise<void>((resolve) => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
      }),
    ),
  );
}

async function rasterize(doc: Document, size: { width: number; height: number }): Promise<Blob> {
  await waitForAssets(doc);
  const { toBlob } = await import("html-to-image");
  const options = { width: size.width, height: size.height, pixelRatio: 1, cacheBust: false, backgroundColor: "#ffffff", style: { margin: "0" }, fontEmbedCSS: await embeddedFontCss(doc) };
  // Safari paints embedded images on the second pass only.
  if (/^((?!chrome|android).)*safari/i.test(navigator.userAgent)) await toBlob(doc.body, options);
  const blob = await toBlob(doc.body, options);
  if (!blob) throw new Error("The browser could not render this visual.");
  return blob;
}

/**
 * Renders layout markup to a PNG without showing it: a hidden frame loads the document, then it is
 * rasterised like a visual on screen. Used to export the same design in other sizes.
 */
export async function htmlToPng(html: string, size: { width: number; height: number }, fonts: VisualFonts): Promise<Blob> {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: "fixed", left: "-20000px", top: "0", width: `${size.width}px`, height: `${size.height}px`, border: "0", opacity: "0", pointerEvents: "none" });
  const loaded = new Promise<void>((resolve, reject) => {
    frame.onload = () => resolve();
    setTimeout(() => reject(new Error("The visual took too long to load.")), 30_000);
  });
  frame.srcdoc = buildVisualDocument(html, size, fonts);
  document.body.appendChild(frame);
  try {
    await loaded;
    const doc = frame.contentDocument;
    if (!doc?.body) throw new Error("The visual could not be loaded.");
    return await rasterize(doc, size);
  } finally {
    frame.remove();
  }
}

/**
 * Shows one generated visual, scaled to the width it is given. HTML layouts live in a sandboxed
 * frame without script access; exporting rasterises that frame's document at full resolution.
 */
export const VisualFrame = React.forwardRef<VisualFrameHandle, Props>(function VisualFrame({ visual, fonts, editable, className, rounded = "rounded-[18px]" }, ref) {
  const wrapper = React.useRef<HTMLDivElement>(null);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = React.useState(0);

  React.useLayoutEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    const update = () => setScale(element.clientWidth / visual.width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [visual.width]);

  const fontKey = `${fonts.families.join("|")}|${(fonts.custom ?? []).map((font) => font.url).join("|")}`;
  const srcDoc = React.useMemo(
    () => (visual.kind === "html" && visual.html ? buildVisualDocument(visual.html, visual, fonts) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visual.kind, visual.html, visual.width, visual.height, fontKey],
  );

  const scaleRef = React.useRef(scale);
  scaleRef.current = scale;
  const stopPhotos = React.useRef<() => void>(() => {});
  const applyEditing = React.useCallback(
    (on: boolean) => {
      const doc = frame.current?.contentDocument;
      if (!doc?.body) return;
      stopPhotos.current();
      setEditable(doc, on);
      const stopPhoto = setPhotoEditing(doc, on, () => scaleRef.current);
      const stopBlocks = setBlockEditing(doc, on, () => scaleRef.current, { width: visual.width, height: visual.height });
      stopPhotos.current = () => {
        stopPhoto();
        stopBlocks();
      };
    },
    [visual.width, visual.height],
  );
  React.useEffect(() => {
    applyEditing(!!editable);
    return () => stopPhotos.current();
  }, [editable, srcDoc, applyEditing]);

  React.useImperativeHandle(
    ref,
    () => ({
      currentHtml: () => {
        const doc = frame.current?.contentDocument;
        return doc?.body ? cleanHtml(doc) : (visual.html ?? null);
      },
      toPng: async () => {
        if (visual.kind === "image" && visual.image_url) {
          const response = await fetch(visual.image_url);
          return await response.blob();
        }
        const doc = frame.current?.contentDocument;
        if (!doc?.body) throw new Error("The visual is still loading. Try again in a moment.");
        return rasterize(doc, visual);
      },
    }),
    [visual],
  );

  return (
    <div ref={wrapper} className={cn("relative w-full overflow-hidden bg-wash", rounded, className)} style={{ aspectRatio: `${visual.width} / ${visual.height}` }}>
      {visual.kind === "image" && visual.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={visual.image_url} alt="" className="size-full object-cover" />
      ) : srcDoc && scale > 0 ? (
        <iframe
          ref={frame}
          title="Post visual"
          sandbox="allow-same-origin"
          srcDoc={srcDoc}
          onLoad={() => applyEditing(!!editable)}
          className={cn("absolute left-0 top-0 origin-top-left border-0", !editable && "pointer-events-none")}
          style={{ width: visual.width, height: visual.height, transform: `scale(${scale})` }}
        />
      ) : null}
    </div>
  );
});
