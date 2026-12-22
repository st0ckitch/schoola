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

function cleanHtml(doc: Document): string {
  const copy = doc.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[contenteditable]").forEach((node) => node.removeAttribute("contenteditable"));
  copy.querySelectorAll("img[data-photo]").forEach((node) => {
    node.removeAttribute("title");
    (node as HTMLElement).style.cursor = "";
  });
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
      stopPhotos.current = setPhotoEditing(doc, on, () => scaleRef.current);
    },
    [],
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
