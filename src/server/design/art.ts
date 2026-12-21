// Drawn elements the layouts use: country flags for chips, small icons, and the white line
// doodles of the school's greeting posts. All inline SVG, so they export with the layout.

let counter = 0;
const uid = (prefix: string) => `${prefix}${(++counter).toString(36)}`;

type FlagArt = { w: number; h: number; body: (id: string) => string };

const stripesH = (colors: string[], w = 30, h = 20, weights?: number[]): FlagArt => {
  const total = (weights ?? colors.map(() => 1)).reduce((a, b) => a + b, 0);
  return {
    w,
    h,
    body: () => {
      let y = 0;
      return colors
        .map((color, i) => {
          const band = (h * (weights?.[i] ?? 1)) / total;
          const rect = `<rect x="0" y="${y.toFixed(3)}" width="${w}" height="${(band + 0.02).toFixed(3)}" fill="${color}"/>`;
          y += band;
          return rect;
        })
        .join("");
    },
  };
};

const stripesV = (colors: string[], w = 30, h = 20): FlagArt => ({
  w,
  h,
  body: () => colors.map((color, i) => `<rect x="${((w * i) / colors.length).toFixed(3)}" y="0" width="${(w / colors.length + 0.02).toFixed(3)}" height="${h}" fill="${color}"/>`).join(""),
});

const nordic = (field: string, cross: string, inner?: string): FlagArt => ({
  w: 32,
  h: 20,
  body: () =>
    `<rect width="32" height="20" fill="${field}"/><path d="M0 10H32M12 0V20" stroke="${cross}" stroke-width="${inner ? 4 : 3.4}"/>${inner ? `<path d="M0 10H32M12 0V20" stroke="${inner}" stroke-width="2"/>` : ""}`,
});

const star = (cx: number, cy: number, r: number, color: string, rotate = 0) => {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.382;
    const angle = (Math.PI / 5) * i - Math.PI / 2 + (rotate * Math.PI) / 180;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(3)},${(cy + radius * Math.sin(angle)).toFixed(3)}`);
  }
  return `<polygon points="${points.join(" ")}" fill="${color}"/>`;
};

const unionJack = (id: string, w = 60, h = 30) =>
  `<clipPath id="${id}t"><path d="M30,15h30v15zv15h-30zh-30v-15zv-15h30z"/></clipPath><g transform="scale(${w / 60} ${h / 30})"><rect width="60" height="30" fill="#012169"/><path d="M0,0L60,30M60,0L0,30" stroke="#fff" stroke-width="6"/><path d="M0,0L60,30M60,0L0,30" clip-path="url(#${id}t)" stroke="#C8102E" stroke-width="4"/><path d="M30,0v30M0,15h60" stroke="#fff" stroke-width="10"/><path d="M30,0v30M0,15h60" stroke="#C8102E" stroke-width="6"/></g>`;

const FLAGS: Record<string, FlagArt> = {
  GB: { w: 60, h: 30, body: (id) => `<clipPath id="${id}s"><rect width="60" height="30"/></clipPath><g clip-path="url(#${id}s)">${unionJack(id)}</g>` },
  US: {
    w: 38,
    h: 20,
    body: () => {
      let out = `<rect width="38" height="20" fill="#fff"/>`;
      for (let i = 0; i < 13; i += 2) out += `<rect y="${((20 / 13) * i).toFixed(3)}" width="38" height="${(20 / 13).toFixed(3)}" fill="#B31942"/>`;
      out += `<rect width="15.2" height="10.77" fill="#0A3161"/>`;
      for (let row = 0; row < 9; row++) for (let col = 0; col < (row % 2 ? 5 : 6); col++) out += `<circle cx="${(1.27 + col * 2.53 + (row % 2 ? 1.265 : 0)).toFixed(2)}" cy="${(1.08 + row * 1.08).toFixed(2)}" r="0.42" fill="#fff"/>`;
      return out;
    },
  },
  IT: stripesV(["#009246", "#FFFFFF", "#CE2B37"]),
  FR: stripesV(["#0055A4", "#FFFFFF", "#EF4135"]),
  IE: { ...stripesV(["#169B62", "#FFFFFF", "#FF883E"], 40, 20) },
  BE: stripesV(["#000000", "#FAE042", "#ED2939"], 30, 26),
  RO: stripesV(["#002B7F", "#FCD116", "#CE1126"]),
  DE: stripesH(["#000000", "#DD0000", "#FFCE00"], 30, 18),
  NL: stripesH(["#AE1C28", "#FFFFFF", "#21468B"]),
  AT: stripesH(["#ED2939", "#FFFFFF", "#ED2939"]),
  HU: stripesH(["#CE2939", "#FFFFFF", "#477050"], 40, 20),
  LU: stripesH(["#EF3340", "#FFFFFF", "#00A3E0"], 30, 18),
  EE: stripesH(["#0072CE", "#000000", "#FFFFFF"], 33, 21),
  LT: stripesH(["#FDB913", "#006A44", "#C1272D"], 30, 18),
  BG: stripesH(["#FFFFFF", "#00966E", "#D62612"], 30, 18),
  AM: stripesH(["#D90012", "#0033A0", "#F2A800"], 40, 20),
  UA: stripesH(["#0057B7", "#FFD700"]),
  PL: stripesH(["#FFFFFF", "#DC143C"], 32, 20),
  LV: stripesH(["#9E3039", "#FFFFFF", "#9E3039"], 40, 20, [2, 1, 2]),
  ES: stripesH(["#AA151B", "#F1BF00", "#AA151B"], 30, 20, [1, 2, 1]),
  SE: nordic("#006AA7", "#FECC00"),
  DK: nordic("#C8102E", "#FFFFFF"),
  FI: nordic("#FFFFFF", "#002F6C"),
  NO: nordic("#BA0C2F", "#FFFFFF", "#00205B"),
  IS: nordic("#02529C", "#FFFFFF", "#DC1E35"),
  CH: { w: 20, h: 20, body: () => `<rect width="20" height="20" fill="#DA291C"/><path d="M8.2 4h3.6v4.2H16v3.6h-4.2V16H8.2v-4.2H4V8.2h4.2z" fill="#fff"/>` },
  CZ: { w: 30, h: 20, body: () => `<rect width="30" height="10" fill="#fff"/><rect y="10" width="30" height="10" fill="#D7141A"/><path d="M0 0L15 10L0 20z" fill="#11457E"/>` },
  JP: { w: 30, h: 20, body: () => `<rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#BC002D"/>` },
  GE: {
    w: 30,
    h: 20,
    body: () => {
      const small = (x: number, y: number) => `<path d="M${x - 0.6} ${y - 2.4}h1.2v1.8h1.8v1.2h-1.8v1.8h-1.2v-1.8h-1.8v-1.2h1.8z" fill="#FF0000"/>`;
      return `<rect width="30" height="20" fill="#fff"/><path d="M0 10H30M15 0V20" stroke="#FF0000" stroke-width="4"/>${small(7, 5)}${small(23, 5)}${small(7, 15)}${small(23, 15)}`;
    },
  },
  CN: { w: 30, h: 20, body: () => `<rect width="30" height="20" fill="#EE1C25"/>${star(5, 5, 3, "#FFFF00")}${star(10, 2, 1, "#FFFF00", 23)}${star(12, 4, 1, "#FFFF00", 45)}${star(12, 7, 1, "#FFFF00", 70)}${star(10, 9, 1, "#FFFF00", 20)}` },
  HK: {
    w: 30,
    h: 20,
    body: () => {
      let petals = "";
      for (let i = 0; i < 5; i++) petals += `<path d="M15 10 C 12.6 8.2 12.4 4.6 15 3.2 C 15.8 5 16.4 7.6 15 10z" fill="#fff" transform="rotate(${i * 72 + 8} 15 10)"/>`;
      return `<rect width="30" height="20" fill="#DE2910"/>${petals}`;
    },
  },
  SG: {
    w: 30,
    h: 20,
    body: () => {
      let stars = "";
      for (let i = 0; i < 5; i++) {
        const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
        stars += star(9.6 + 2.2 * Math.cos(a), 5 + 2.2 * Math.sin(a), 0.75, "#fff");
      }
      return `<rect width="30" height="10" fill="#EF3340"/><rect y="10" width="30" height="10" fill="#fff"/><circle cx="6.2" cy="5" r="3.4" fill="#fff"/><circle cx="7.4" cy="5" r="3.2" fill="#EF3340"/>${stars}`;
    },
  },
  CA: {
    w: 40,
    h: 20,
    body: () =>
      `<rect width="40" height="20" fill="#fff"/><rect width="10" height="20" fill="#D52B1E"/><rect x="30" width="10" height="20" fill="#D52B1E"/><path d="M20 3.2l1.3 2.4 1.5-.8-.6 3.6 2.2-2.4.4 1.2 2.2-.4-.8 2.4 1 .5-3.6 2.9.4 1.2-3.4-.4V17h-1.2v-3.2l-3.4.4.4-1.2-3.6-2.9 1-.5-.8-2.4 2.2.4.4-1.2 2.2 2.4-.6-3.6 1.5.8z" fill="#D52B1E"/>`,
  },
  AE: { w: 40, h: 20, body: () => `<rect width="40" height="20" fill="#fff"/><rect width="40" height="6.67" fill="#00732F"/><rect y="13.33" width="40" height="6.67" fill="#000"/><rect width="10" height="20" fill="#FF0000"/>` },
  QA: {
    w: 44,
    h: 17,
    body: () => {
      let d = "M0 0H12";
      for (let i = 0; i < 9; i++) {
        const y0 = (17 / 9) * i;
        d += `L17 ${(y0 + 17 / 18).toFixed(2)}L12 ${(y0 + 17 / 9).toFixed(2)}`;
      }
      return `<rect width="44" height="17" fill="#8A1538"/><path d="${d}H0z" fill="#fff"/>`;
    },
  },
  TR: { w: 30, h: 20, body: () => `<rect width="30" height="20" fill="#E30A17"/><circle cx="11" cy="10" r="5" fill="#fff"/><circle cx="12.25" cy="10" r="4" fill="#E30A17"/>${star(17.2, 10, 2.1, "#fff", -18)}` },
  GR: {
    w: 27,
    h: 18,
    body: () => {
      let out = `<rect width="27" height="18" fill="#0D5EAF"/>`;
      for (let i = 1; i < 9; i += 2) out += `<rect y="${i * 2}" width="27" height="2" fill="#fff"/>`;
      return `${out}<rect width="10" height="10" fill="#0D5EAF"/><path d="M0 4h10v2H0zM4 0h2v10H4z" fill="#fff"/>`;
    },
  },
  PT: { w: 30, h: 20, body: () => `<rect width="12" height="20" fill="#006600"/><rect x="12" width="18" height="20" fill="#FF0000"/><circle cx="12" cy="10" r="4.4" fill="none" stroke="#FFE900" stroke-width="1.2"/><path d="M10 7.4h4v3.6c0 1.6-2 2.4-2 2.4s-2-.8-2-2.4z" fill="#fff" stroke="#FF0000" stroke-width=".6"/>` },
  KR: {
    w: 30,
    h: 20,
    body: () => {
      const bars = (x: number, y: number, rotate: number) => `<g transform="rotate(${rotate} ${x} ${y})" fill="#000"><rect x="${x - 2.5}" y="${y - 2}" width="5" height=".9"/><rect x="${x - 2.5}" y="${y - 0.45}" width="5" height=".9"/><rect x="${x - 2.5}" y="${y + 1.1}" width="5" height=".9"/></g>`;
      return `<rect width="30" height="20" fill="#fff"/><g transform="rotate(33.7 15 10)"><path d="M10 10a5 5 0 0 1 10 0a2.5 2.5 0 0 1-5 0a2.5 2.5 0 0 0-5 0z" fill="#CD2E3A"/><path d="M20 10a5 5 0 0 1-10 0a2.5 2.5 0 0 1 5 0a2.5 2.5 0 0 0 5 0z" fill="#0047A0"/></g>${bars(6.2, 4.6, -56.3)}${bars(23.8, 15.4, -56.3)}${bars(23.8, 4.6, 56.3)}${bars(6.2, 15.4, 56.3)}`;
    },
  },
  AU: { w: 40, h: 20, body: (id) => `<rect width="40" height="20" fill="#012169"/><clipPath id="${id}q"><rect width="20" height="10"/></clipPath><g clip-path="url(#${id}q)">${unionJack(id, 20, 10)}</g>${star(10, 15, 2.4, "#fff")}${star(30, 3.6, 1.1, "#fff")}${star(26, 9.2, 1.1, "#fff")}${star(33.6, 8.2, 1.1, "#fff")}${star(30, 16.6, 1.2, "#fff")}` },
  NZ: { w: 40, h: 20, body: (id) => `<rect width="40" height="20" fill="#012169"/><clipPath id="${id}q"><rect width="20" height="10"/></clipPath><g clip-path="url(#${id}q)">${unionJack(id, 20, 10)}</g>${star(30, 4, 1.3, "#C8102E")}${star(26, 9.4, 1.3, "#C8102E")}${star(33.4, 8.4, 1.1, "#C8102E")}${star(30, 16.4, 1.4, "#C8102E")}` },
  IN: { w: 30, h: 20, body: () => `<rect width="30" height="6.67" fill="#FF9933"/><rect y="6.67" width="30" height="6.67" fill="#fff"/><rect y="13.33" width="30" height="6.67" fill="#138808"/><circle cx="15" cy="10" r="2.6" fill="none" stroke="#000080" stroke-width=".6"/><circle cx="15" cy="10" r=".6" fill="#000080"/>` },
  IL: { w: 30, h: 22, body: () => `<rect width="30" height="22" fill="#fff"/><rect y="2" width="30" height="3.3" fill="#0038B8"/><rect y="16.7" width="30" height="3.3" fill="#0038B8"/><path d="M15 6.6l3.8 6.6H11.2zM15 15.4l-3.8-6.6h7.6z" fill="none" stroke="#0038B8" stroke-width=".9"/>` },
  AZ: { w: 30, h: 15, body: () => `<rect width="30" height="5" fill="#00B5E2"/><rect y="5" width="30" height="5" fill="#EF3340"/><rect y="10" width="30" height="5" fill="#509E2F"/><circle cx="14.2" cy="7.5" r="2" fill="#fff"/><circle cx="14.8" cy="7.5" r="1.65" fill="#EF3340"/>${star(17, 7.5, 0.95, "#fff")}` },
  KZ: { w: 30, h: 15, body: () => `<rect width="30" height="15" fill="#00AFCA"/><circle cx="15" cy="6.8" r="2.4" fill="#FEC50C"/>` },
  MT: { w: 30, h: 20, body: () => `<rect width="15" height="20" fill="#fff"/><rect x="15" width="15" height="20" fill="#CF142B"/>` },
};

const FLAG_ALIASES: Record<string, string> = { UK: "GB", EN: "GB", USA: "US", HONGKONG: "HK", KOREA: "KR", UAE: "AE", GEORGIA: "GE" };

/** An inline SVG flag `height` px tall, or an empty string for a country without a drawing. */
export function flagSvg(code: string, height: number): string {
  const key = FLAG_ALIASES[code.toUpperCase()] ?? code.toUpperCase();
  const art = FLAGS[key];
  if (!art) return "";
  const width = (height * art.w) / art.h;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.w} ${art.h}" width="${width.toFixed(1)}" height="${height.toFixed(1)}" style="display:block;flex:none;box-shadow:0 0 0 1px rgba(0,0,0,.08)">${art.body(uid("f"))}</svg>`;
}

export function hasFlag(code: string): boolean {
  return !!FLAGS[FLAG_ALIASES[code.toUpperCase()] ?? code.toUpperCase()];
}

/** Small solid icons for chips, in the chip's text colour. */
export function iconSvg(kind: "date" | "time" | "place" | "money", size: number, color: string): string {
  const paths: Record<typeof kind, string> = {
    date: `<rect x="3" y="5" width="18" height="16" rx="3" fill="none" stroke="${color}" stroke-width="2.4"/><path d="M3 10h18" stroke="${color}" stroke-width="2.4"/><path d="M8 3v4M16 3v4" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>`,
    time: `<circle cx="12" cy="12" r="9" fill="none" stroke="${color}" stroke-width="2.4"/><path d="M12 7v5.4l3.6 2.2" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    place: `<path d="M12 2.5c-4.4 0-7.6 3.3-7.6 7.5 0 5.6 7.6 11.5 7.6 11.5s7.6-5.9 7.6-11.5c0-4.2-3.2-7.5-7.6-7.5z" fill="${color}"/><circle cx="12" cy="10" r="2.9" fill="#fff"/>`,
    money: `<rect x="2.5" y="6" width="19" height="12" rx="2.5" fill="none" stroke="${color}" stroke-width="2.2"/><circle cx="12" cy="12" r="2.6" fill="none" stroke="${color}" stroke-width="2.2"/>`,
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size.toFixed(1)}" height="${size.toFixed(1)}" style="display:block;flex:none">${paths[kind]}</svg>`;
}

// ---- Doodles -------------------------------------------------------------------------------
// Hand-drawn line art on a 100 × 100 grid, drawn with round ends like chalk on a board.

export const DOODLES: Record<string, string> = {
  star: `<path d="M50 9l11.6 26.6 28.8 2.7-21.8 19 6.5 28.3L50 70.8 24.9 85.6l6.5-28.3-21.8-19 28.8-2.7z"/>`,
  sparkle: `<path d="M50 8c3 26 16 39 42 42-26 3-39 16-42 42-3-26-16-39-42-42 26-3 39-16 42-42z"/>`,
  cloud: `<path d="M26 74c-11 0-17-8-15-16 2-7 8-10 14-9 0-11 9-19 20-17 5-9 19-12 27-3 6 7 5 13 4 16 9 0 15 6 14 14-1 9-8 15-16 15z"/><path d="M40 60c4-4 10-4 14 0"/>`,
  sun: `<circle cx="50" cy="50" r="16"/><path d="M50 50c3 0 4 3 2 5-3 2-7 0-7-4 0-5 6-8 10-5 5 3 4 11-1 13"/><path d="M50 22V10M50 90V78M22 50H10M90 50H78M30.2 30.2l-8.5-8.5M78.3 78.3l-8.5-8.5M30.2 69.8l-8.5 8.5M78.3 21.7l-8.5 8.5"/>`,
  plane: `<path d="M14 52L88 20 66 82 48 60z"/><path d="M48 60L88 20M48 60l-4 18 12-12"/>`,
  trail: `<path d="M8 86c10-2 14-10 10-16-3-5 2-10 9-8 8 2 12-4 12-10" stroke-dasharray="1 9"/>`,
  cap: `<path d="M8 40L50 23l42 17-42 17z"/><path d="M27 48v17c12 9 34 9 46 0V48"/><path d="M86 43v22"/><path d="M83 68l3 9 3-9z"/>`,
  flower: `<circle cx="50" cy="50" r="8"/><path d="M50 42c-6-12 6-24 12-14 3 6-4 11-12 14zM58 48c12-6 24 6 14 12-6 3-11-4-14-12zM56 58c6 12-6 24-12 14-3-6 4-11 12-14zM44 58c-12 6-24-6-14-12 6-3 11 4 14 12zM42 46c-12-4-14-18-2-17 7 0 8 8 2 17z"/>`,
  butterfly: `<path d="M50 34v38"/><path d="M50 44c-8-14-30-20-32-6-1 10 14 14 32 6zM50 44c8-14 30-20 32-6 1 10-14 14-32 6zM50 54c-6 6-22 16-24 6-1-8 12-10 24-6zM50 54c6 6 22 16 24 6 1-8-12-10-24-6z"/><path d="M50 34c-3-6-6-8-9-9M50 34c3-6 6-8 9-9"/>`,
  heart: `<path d="M50 84C24 64 10 50 12 34c2-14 20-20 30-10 4 4 6 7 8 10 2-3 4-6 8-10 10-10 28-4 30 10 2 16-12 30-38 50z"/>`,
  book: `<path d="M10 28c14-6 28-6 40 4 12-10 26-10 40-4v50c-14-6-28-6-40 4-12-10-26-10-40-4z"/><path d="M50 32v50"/>`,
  pencil: `<path d="M22 78l6-20 44-44 14 14-44 44z"/><path d="M28 58l14 14M64 22l14 14"/>`,
  bulb: `<path d="M36 66c0-10-14-16-14-32 0-16 12-26 28-26s28 10 28 26c0 16-14 22-14 32z"/><path d="M38 76h24M41 86h18M44 46l6 8 6-8"/>`,
  note: `<path d="M38 78V28l40-10v48"/><circle cx="28" cy="78" r="10"/><circle cx="68" cy="68" r="10"/>`,
  swirl: `<path d="M10 64c14-30 32-40 44-28 9 9-1 24-10 18-8-5 2-24 18-26 14-2 24 10 28 22"/>`,
  ball: `<circle cx="50" cy="50" r="36"/><path d="M50 14c-12 12-12 60 0 72M50 14c12 12 12 60 0 72M14 50h72"/>`,
  trophy: `<path d="M30 14h40v20c0 14-8 24-20 24s-20-10-20-24z"/><path d="M30 22H16c0 12 6 18 16 18M70 22h14c0 12-6 18-16 18M50 58v14M34 86h32M38 72h24v14H38z"/>`,
  balloon: `<path d="M50 70c-14 0-24-14-24-30 0-14 10-26 24-26s24 12 24 26c0 16-10 30-24 30z"/><path d="M50 70l-4 6h8z"/><path d="M50 76c-4 6 4 10 0 18"/>`,
};

export type DoodleName = keyof typeof DOODLES;

export function doodleSvg(name: string, size: number, color: string, rotate = 0, stroke = 3.4): string {
  const art = DOODLES[name] ?? DOODLES.sparkle;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size.toFixed(0)}" height="${size.toFixed(0)}" style="display:block;overflow:visible;transform:rotate(${rotate.toFixed(0)}deg)" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${art}</svg>`;
}
