export const DOCUMENT_PRESETS = [
  { id: 'lecture', label: 'Конспект лекции', description: 'Компактные строки и небольшой отступ абзаца.', settings: { fontSize: 29, lineHeight: 1.3, paragraphIndent: 120, paragraphGap: 15, wordSpacing: 80 } },
  { id: 'summary', label: 'Краткие тезисы', description: 'Свободнее интервалы для списков и коротких пунктов.', settings: { fontSize: 29, lineHeight: 1.8, paragraphIndent: 0, paragraphGap: 35, wordSpacing: 90 } },
  { id: 'report', label: 'Развёрнутые записи', description: 'Выраженная красная строка и ровный основной текст.', settings: { fontSize: 29, lineHeight: 1.3, paragraphIndent: 200, paragraphGap: 20, wordSpacing: 84 } },
] as const;
