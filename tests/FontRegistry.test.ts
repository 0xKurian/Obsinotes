import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractPrimaryFontName,
  formatCssFontFamily,
  getAvailableFontOptions,
  parseCustomFontList,
  querySystemFonts,
  resetFontRegistryCacheForTest
} from "../src/text/FontRegistry";
import { sanitizeSettings } from "../src/settings/NotePagesSettings";

describe("FontRegistry & Default Font Settings", () => {
  it("formats CSS font-family strings safely with quoting and fallbacks", () => {
    assert.equal(formatCssFontFamily(""), "Inter, sans-serif");
    assert.equal(formatCssFontFamily("Comic Sans MS"), '"Comic Sans MS", sans-serif');
    assert.equal(formatCssFontFamily("Georgia"), "Georgia, sans-serif");
    assert.equal(formatCssFontFamily("monospace"), "monospace");
    assert.equal(formatCssFontFamily("var(--font-text, sans-serif)"), "var(--font-text, sans-serif)");
    assert.equal(formatCssFontFamily('"OpenDyslexic", sans-serif'), '"OpenDyslexic", sans-serif');
  });

  it("extracts primary font names and parses comma-separated custom fonts", () => {
    assert.equal(extractPrimaryFontName('"Comic Sans MS", sans-serif'), "Comic Sans MS");
    assert.equal(extractPrimaryFontName("Inter, sans-serif"), "Inter");
    assert.deepEqual(
      parseCustomFontList(' "Sassoon Primary", OpenDyslexic , sassoon primary , '),
      ["Sassoon Primary", "OpenDyslexic"]
    );
  });

  it("queries local system fonts when queryLocalFonts API is available and falls back safely", async () => {
    resetFontRegistryCacheForTest();
    const prevWin = (globalThis as unknown as { window?: unknown }).window;

    try {
      (globalThis as unknown as { window: unknown }).window = {
        queryLocalFonts: async () => [
          { family: "Zebra School" },
          { family: "Arial" },
          { family: "Arial" }
        ]
      };

      const opts = await querySystemFonts(["Sassoon Primary"]);
      assert.ok(opts.some((o) => o.label === "Sassoon Primary" && o.isCustom));
      assert.ok(opts.some((o) => o.label === "Zebra School" && o.isSystem));
      assert.equal(opts.filter((o) => o.label === "Arial").length, 1);

      resetFontRegistryCacheForTest();
      (globalThis as unknown as { window: unknown }).window = {
        queryLocalFonts: async () => {
          throw new Error("Permission denied");
        }
      };
      const fallbackOpts = await querySystemFonts(["OpenDyslexic"]);
      assert.ok(fallbackOpts.some((o) => o.label === "Inter (Default)"));
      assert.ok(fallbackOpts.some((o) => o.label === "OpenDyslexic" && o.isCustom));
    } finally {
      resetFontRegistryCacheForTest();
      (globalThis as unknown as { window?: unknown }).window = prevWin;
    }
  });

  it("sanitizes defaultFontFamily and customFontFamilies in settings", () => {
    const sanitized = sanitizeSettings({
      defaultFontFamily: "Comic Sans MS",
      customFontFamilies: ["  Sassoon Primary ", "OpenDyslexic", "sassoon primary", "", 123]
    });
    assert.equal(sanitized.defaultFontFamily, '"Comic Sans MS", sans-serif');
    assert.deepEqual(sanitized.customFontFamilies, ["Sassoon Primary", "OpenDyslexic"]);

    const opts = getAvailableFontOptions(sanitized.customFontFamilies);
    assert.ok(opts.some((o) => o.label === "Sassoon Primary"));
  });
});
