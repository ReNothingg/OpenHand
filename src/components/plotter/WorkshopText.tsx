import { useEffect, useMemo, useState } from "react";
import { BUILTIN_GFONT_FAMILIES, loadBundledGFont } from "../../plotter/gfont";
import { bounds, type Stroke } from "../../plotter/workshop";
import {
  layoutWorkshopText,
  MAX_WORKSHOP_TEXT_HEIGHT,
  MAX_WORKSHOP_TEXT_LENGTH,
  MIN_WORKSHOP_TEXT_HEIGHT,
  type WorkshopFont,
} from "../../plotter/workshopText";
import Icon from "../Icon";

export type WorkshopFontOption = { plotterFontId: string; name: string; font: WorkshopFont };

export default function WorkshopText({
  customFonts,
  onAdd,
}: {
  customFonts: WorkshopFontOption[];
  onAdd: (strokes: Stroke[], name: string) => void;
}) {
  const [text, setText] = useState("");
  const [fontId, setFontId] = useState("opengost-b-original");
  const [height, setHeight] = useState("5");
  const customFont = customFonts.find(option => option.plotterFontId === fontId)?.font;
  const request = useMemo(
    () => ({ text: text.trim(), fontId, customFont, height: Number(height) }),
    [text, fontId, customFont, height],
  );
  const [result, setResult] = useState<{ request: typeof request; strokes?: Stroke[]; error?: string }>();
  const current = result?.request === request ? result : undefined;

  useEffect(() => {
    if (!request.text) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const font = request.customFont ?? await loadBundledGFont(request.fontId);
        const strokes = await layoutWorkshopText(request.text, font, request.height);
        if (!cancelled) setResult({ request, strokes });
      } catch (reason) {
        const error = reason instanceof Error ? reason.message : "Не удалось подготовить надпись.";
        if (!cancelled) setResult({ request, error });
      }
    }, 140);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [request]);

  const strokes = current?.strokes;
  const preview = useMemo(() => {
    if (!strokes) return null;
    const box = bounds(strokes);
    const path = strokes.map(stroke => stroke.map((point, index) => (
      `${index ? "L" : "M"}${point.x.toFixed(3)} ${point.y.toFixed(3)}`
    )).join(" ")).join(" ");
    const viewBox = `${box.minX - 1} ${box.minY - 1} ${box.width + 2} ${box.height + 2}`;
    return { path, viewBox };
  }, [strokes]);

  return (
    <details className="oh-disclosure">
      <summary>Текст</summary>
      <form className="workshop-tool-form" onSubmit={event => {
        event.preventDefault();
        if (strokes) onAdd(strokes, request.text.replace(/\s+/gu, " "));
      }}>
        <label className="workshop-field">
          <span>Надпись</span>
          <textarea
            rows={2}
            maxLength={MAX_WORKSHOP_TEXT_LENGTH}
            placeholder="Например, ⌀12 ±0,1"
            value={text}
            onChange={event => setText(event.target.value)}
          />
        </label>
        <label className="workshop-field">
          <span>Шрифт</span>
          <select value={fontId} onChange={event => setFontId(event.target.value)}>
            {BUILTIN_GFONT_FAMILIES.map(family => (
              <optgroup key={family.id} label={family.label}>
                {family.variants.map(variant => (
                  <option key={variant.id} value={variant.id} label={`${family.label} · ${variant.label}`}>
                    {variant.label}
                  </option>
                ))}
              </optgroup>
            ))}
            {customFonts.length > 0 && (
              <optgroup label="Мои GFont">
                {customFonts.map(option => <option key={option.plotterFontId} value={option.plotterFontId}>{option.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <label className="workshop-field">
          <span>Высота прописных, мм</span>
          <input
            type="number"
            min={MIN_WORKSHOP_TEXT_HEIGHT}
            max={MAX_WORKSHOP_TEXT_HEIGHT}
            step="any"
            required
            value={height}
            onChange={event => setHeight(event.target.value)}
          />
        </label>
        {preview && <svg className="workshop-text-preview" viewBox={preview.viewBox} role="img" aria-label="Предпросмотр надписи">
          <path d={preview.path} fill="none" stroke="currentColor" strokeWidth={0.3} strokeLinecap="round" strokeLinejoin="round" />
        </svg>}
        {current?.error && <p className="plotter-warning" role="alert">{current.error}</p>}
        <button className="oh-button" type="submit" disabled={!strokes}>
          <Icon name="plus" />
          <span>Добавить текст</span>
        </button>
      </form>
    </details>
  );
}
