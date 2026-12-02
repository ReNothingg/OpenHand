export const DEFAULT_WRITING_CONFIG = Object.freeze({
  feedRate: 1800, letterSpacing: 0.1, optimizePath: false, compactPaths: true,
});

// Stable font/profile IDs preserve previously saved documents.
export const DEFAULT_HANDWRITING_SETTINGS = {
  fontType: "plotter", plotterFontId: "pavel-notes-original", trueHandwriting: true,
  // Measured on the notebook photos: a 3.7 mm x-height, one line per two
  // 5 mm cells, a 0.44 mm line of dark blue ballpoint ink at that height
  // (median over 40 photographed words) and word gaps of 0.86 x-height
  // between the inks (most between 0.6 and 1.1). Written with
  // letters cut from different words, a word comes out 3% narrower than
  // the same word on the photos; the width restores it. The author carries
  // a word that does not fit to the next line instead of squeezing the
  // line, so line fitting only takes up a few percent.
  fontSize: 29, lineHeight: 1.3, inkColor: "#2c2e72",
  penWidthMm: 0.45, inkVariation: 12, paperTexture: true,
  glyphVariation: 3, connectionStrength: 100, pressureVariation: 0,
  maxWordTilt: 0.7, maxLift: 0.4, maxLetterSpacing: 0.15,
  authorSlant: 0, authorWidth: 103, authorRhythm: 10, authorBaseline: 10,
  wordSpacing: 80, spaceVariation: 50, wordCoherence: 100, endCompression: 0,
  lineFitCompression: 4,
  ascenderScale: 100, descenderScale: 100, correctionChance: 0, fatigueEnabled: false,
  fontRandomization: 0, maxLineDrift: 0, lineLife: 70,
};

export const NOTEBOOK_2026_10_DEFAULTS = Object.freeze({
  ...DEFAULT_HANDWRITING_SETTINGS,
  fontSize: 36, lineHeight: 1.15, penWidthMm: 0.48, glyphVariation: 4,
  authorSlant: -3, authorWidth: 84, authorRhythm: 12, authorBaseline: 8,
  wordSpacing: 76, lineFitCompression: 6, ascenderScale: 85, descenderScale: 85, lineLife: 55,
});

const SQUARED_LAYOUT = Object.freeze({
  fontSize: 28, lineHeight: 1.35, authorSlant: 0, authorWidth: 103, wordSpacing: 70,
  ascenderScale: 100, descenderScale: 100,
});
export const SQUARED_NOTEBOOK_DEFAULTS = Object.freeze({
  ...NOTEBOOK_2026_10_DEFAULTS, ...SQUARED_LAYOUT,
});

// Earlier defaults (2026-10-04, the first letter-tracing build, the
// twelve-photo build of 2026-10-05, the spacing build of 2026-10-06 and the
// audited build of 2026-10-11).
// Untouched settings saved with these values, or with older drafts derived
// from them, are upgraded.
export const PREVIOUS_NOTEBOOK_DEFAULTS = Object.freeze({
  ...NOTEBOOK_2026_10_DEFAULTS, ...SQUARED_LAYOUT, inkColor: "#303f7b",
  fontSize: 32, lineHeight: 1.18, penWidthMm: 0.32, wordSpacing: 86, spaceVariation: 24,
  authorWidth: 100, lineFitCompression: 20,
});
export const TRACED_NOTEBOOK_DEFAULTS = Object.freeze({
  ...NOTEBOOK_2026_10_DEFAULTS, ...SQUARED_LAYOUT, inkColor: "#303f7b", penWidthMm: 0.42,
  wordSpacing: 105, spaceVariation: 40, authorWidth: 100, lineFitCompression: 20,
});
export const PHOTO_NOTEBOOK_DEFAULTS = Object.freeze({
  ...NOTEBOOK_2026_10_DEFAULTS, ...SQUARED_LAYOUT, penWidthMm: 0.58, wordSpacing: 100, authorWidth: 100, lineFitCompression: 20,
});
export const SPACED_NOTEBOOK_DEFAULTS = Object.freeze({
  ...NOTEBOOK_2026_10_DEFAULTS, ...SQUARED_LAYOUT, penWidthMm: 0.58, authorWidth: 105,
});
export const AUDITED_NOTEBOOK_DEFAULTS = Object.freeze({
  ...NOTEBOOK_2026_10_DEFAULTS, ...SQUARED_LAYOUT, authorWidth: 105,
});
