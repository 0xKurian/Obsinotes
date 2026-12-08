export interface FontOption {
  label: string;
  value: string;
  isSystem?: boolean;
  isCustom?: boolean;
}

interface LocalFontEntry {
  family: string;
}

const GENERIC_FONT_FAMILIES = new Set([
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace"
]);

export const BASE_FONT_PRESETS: readonly FontOption[] = [
  { label: "Inter (Default)", value: "Inter, sans-serif" },
  { label: "Obsidian Theme Font", value: "var(--font-text, sans-serif)" },
  { label: "Sans-Serif", value: "sans-serif" },
  { label: "Serif", value: "serif" },
  { label: "Monospace", value: "monospace" }
];

const CURATED_SYSTEM_FONTS: readonly string[] = [
  "Arial",
  "Calibri",
  "Cambria",
  "Candara",
  "Century Gothic",
  "Comic Sans MS",
  "Consolas",
  "Courier New",
  "DejaVu Sans",
  "Georgia",
  "Helvetica",
  "Helvetica Neue",
  "Liberation Sans",
  "Lucida Console",
  "Noto Sans",
  "OpenDyslexic",
  "Palatino",
  "Roboto",
  "Sassoon Primary",
  "Segoe UI",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Ubuntu",
  "Verdana"
];

let cachedLocalFontFamilies: string[] | null = null;
let localFontQueryPromise: Promise<string[]> | null = null;

export function formatCssFontFamily(rawFamily: string): string {
  const trimmed = rawFamily.trim();
  if (!trimmed) {
    return "Inter, sans-serif";
  }
  const lower = trimmed.toLowerCase();
  if (
    trimmed.includes(",") ||
    lower.startsWith("var(") ||
    GENERIC_FONT_FAMILIES.has(lower)
  ) {
    return trimmed;
  }
  const clean = trimmed.replace(/^["']|["']$/g, "").trim();
  if (!clean) {
    return "Inter, sans-serif";
  }
  const needsQuotes = /[^a-zA-Z0-9_-]/.test(clean);
  const quoted = needsQuotes ? `"${clean.replace(/"/g, '\\"')}"` : clean;
  return `${quoted}, sans-serif`;
}

export function extractPrimaryFontName(fontFamily: string): string {
  const trimmed = (fontFamily || "").trim();
  if (!trimmed) {
    return "Inter";
  }
  const firstPart = trimmed.split(",")[0]?.trim() || trimmed;
  return firstPart.replace(/^["']|["']$/g, "").trim();
}

export function parseCustomFontList(raw: string): string[] {
  if (!raw || typeof raw !== "string") {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const clean = part.trim().replace(/^["']|["']$/g, "").trim();
    if (!clean) {
      continue;
    }
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

export function isFontAvailableInBrowser(familyName: string): boolean {
  if (typeof createEl !== "function") {
    return true;
  }
  try {
    const canvas = createEl("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ctx.measureText !== "function") {
      return true;
    }
    const sample = "mmmmmmmmmmlliWWWW1234567890";
    const safeName = familyName.replace(/"/g, '\\"');
    const baselines: Array<"monospace" | "sans-serif" | "serif"> = ["monospace", "sans-serif", "serif"];
    for (const base of baselines) {
      ctx.font = `72px ${base}`;
      const baseWidth = ctx.measureText(sample).width;
      ctx.font = `72px "${safeName}", ${base}`;
      const testWidth = ctx.measureText(sample).width;
      if (Math.abs(testWidth - baseWidth) > 0.1) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

export function getAvailableFontOptions(customFonts: readonly string[] = []): FontOption[] {
  const options: FontOption[] = [...BASE_FONT_PRESETS];
  const seenValues = new Set(options.map((opt) => opt.value.toLowerCase()));
  const seenLabels = new Set(options.map((opt) => extractPrimaryFontName(opt.value).toLowerCase()));

  const addFamily = (rawName: string, flags: { isSystem?: boolean; isCustom?: boolean }): void => {
    const clean = rawName.trim().replace(/^["']|["']$/g, "").trim();
    if (!clean) {
      return;
    }
    const cssVal = formatCssFontFamily(clean);
    const valKey = cssVal.toLowerCase();
    const labelKey = clean.toLowerCase();
    if (seenValues.has(valKey) || seenLabels.has(labelKey)) {
      return;
    }
    seenValues.add(valKey);
    seenLabels.add(labelKey);
    options.push({
      label: clean,
      value: cssVal,
      ...flags
    });
  };

  for (const custom of customFonts) {
    addFamily(custom, { isCustom: true });
  }

  if (cachedLocalFontFamilies && cachedLocalFontFamilies.length > 0) {
    for (const fam of cachedLocalFontFamilies) {
      addFamily(fam, { isSystem: true });
    }
    return options;
  }

  for (const fam of CURATED_SYSTEM_FONTS) {
    if (isFontAvailableInBrowser(fam)) {
      addFamily(fam, { isSystem: true });
    }
  }

  return options;
}

export async function querySystemFonts(customFonts: readonly string[] = []): Promise<FontOption[]> {
  if (cachedLocalFontFamilies !== null) {
    return getAvailableFontOptions(customFonts);
  }

  if (!localFontQueryPromise) {
    localFontQueryPromise = (async () => {
      try {
        const win = typeof window !== "undefined"
          ? (window as unknown as { queryLocalFonts?: () => Promise<LocalFontEntry[]> })
          : undefined;
        if (win && typeof win.queryLocalFonts === "function") {
          const entries = await win.queryLocalFonts();
          if (Array.isArray(entries) && entries.length > 0) {
            const unique = new Set<string>();
            for (const entry of entries) {
              if (entry && typeof entry.family === "string" && entry.family.trim().length > 0) {
                unique.add(entry.family.trim());
              }
            }
            const sorted = Array.from(unique).sort((a, b) => a.localeCompare(b));
            cachedLocalFontFamilies = sorted;
            return sorted;
          }
        }
      } catch {
        cachedLocalFontFamilies = [];
        return [];
      }
      cachedLocalFontFamilies = [];
      return [];
    })();
  }

  await localFontQueryPromise;
  return getAvailableFontOptions(customFonts);
}

export function resetFontRegistryCacheForTest(): void {
  cachedLocalFontFamilies = null;
  localFontQueryPromise = null;
}
