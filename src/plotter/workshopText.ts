import type { GFontGlyph } from "./gfont";
import { alignToOrigin, MAX_POINTS, type Stroke } from "./workshop";

export const MAX_WORKSHOP_TEXT_LENGTH = 500;
export const MIN_WORKSHOP_TEXT_HEIGHT = 0.5;
export const MAX_WORKSHOP_TEXT_HEIGHT = 200;

export type WorkshopFont = {
  getGlyph(codePoint: number): Promise<GFontGlyph | null>;
};

export async function layoutWorkshopText(text: string, font: WorkshopFont, height: number) {
  if (!Number.isFinite(height) || height < MIN_WORKSHOP_TEXT_HEIGHT || height > MAX_WORKSHOP_TEXT_HEIGHT) {
    throw new Error("Укажите высоту прописных от 0,5 до 200 мм.");
  }
  const source = text.normalize("NFC").trim();
  if (!source || source.length > MAX_WORKSHOP_TEXT_LENGTH) {
    throw new Error(`Введите надпись длиной до ${MAX_WORKSHOP_TEXT_LENGTH} символов.`);
  }

  const glyphs = new Map<string, GFontGlyph | null>();
  for (const char of new Set("НHАA0" + source)) {
    if (!/\s/u.test(char)) glyphs.set(char, await font.getGlyph(char.codePointAt(0)!));
  }
  const capHeight = [..."НHАA0"].map(char => {
    const glyph = glyphs.get(char);
    return glyph ? glyph.bounds.maxY - glyph.bounds.minY : 0;
  }).find(value => value > 0) ?? 280;
  const scale = height / capHeight;
  const letterGap = height * 0.18;
  const space = height * 0.5;
  const lineHeight = height * 1.5;
  const strokes: Stroke[] = [];
  const missing = new Set<string>();
  let pointCount = 0;

  for (const [lineIndex, line] of source.split(/\r\n?|\n/).entries()) {
    let cursor = 0;
    const baseline = lineIndex * lineHeight;
    for (const char of line) {
      if (/\s/u.test(char)) {
        cursor += char === "\t" ? space * 4 : space;
        continue;
      }
      const glyph = glyphs.get(char);
      if (!glyph?.points.length) {
        missing.add(char);
        continue;
      }
      pointCount += glyph.points.length;
      if (pointCount > MAX_POINTS) throw new Error("Надпись содержит больше 100 000 точек.");

      const firstStroke = strokes.length;
      let stroke: Stroke = [];
      glyph.points.forEach((point, index) => {
        if (glyph.flags[index] === 0) {
          if (stroke.length > 1) strokes.push(stroke);
          stroke = [];
        }
        stroke.push({
          x: cursor + (point.x - glyph.bounds.minX) * scale,
          y: baseline + point.y * scale,
        });
      });
      if (stroke.length > 1) strokes.push(stroke);
      if (strokes.length === firstStroke) missing.add(char);
      cursor += (glyph.bounds.maxX - glyph.bounds.minX) * scale + letterGap;
    }
  }

  if (missing.size) {
    const symbols = [...missing].slice(0, 8).map(char => `«${char}»`).join(", ");
    throw new Error(`В этом шрифте нет символов ${symbols}${missing.size > 8 ? "…" : ""}.`);
  }
  return alignToOrigin(strokes);
}
