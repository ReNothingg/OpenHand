import PanelResizeHandle from "./components/PanelResizeHandle";
import usePanelWidth from "./hooks/usePanelWidth";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  PAGE_SIZES,
  STORAGE_KEYS,
} from "./app/config";
import { SAMPLE_MARKDOWN, SAMPLE_TEX } from "./app/samples";
import EditorPanel from "./components/editor/EditorPanel";
import PreviewPanel from "./components/preview/PreviewPanel";
import SettingsPanel from "./components/settings/SettingsPanel";
import PlotterWorkshop from "./components/plotter/PlotterWorkshop";
import EmergencyStopNotice from "./components/plotter/EmergencyStopNotice";
import PlotterDevicePage from "./components/plotter/PlotterDevicePage";
import PlotterFooter from "./components/plotter/PlotterFooter";
import AppHeader from "./components/shell/AppHeader";
import MenuButton from "./components/shell/MenuButton";
import Icon from "./components/Icon";
import { serializePlotterGcode } from "./gcode/penModel";
import { requestPrint } from "./lib/print";
import { useDocumentPersistence } from "./hooks/useDocumentPersistence";
import { useDebouncedValue } from "./hooks/useDebouncedValue";
import { useIntegratedPlotter } from "./hooks/useIntegratedPlotter";
import { usePreviewInteractions } from "./hooks/usePreviewInteractions";
import { useRenderedPages } from "./hooks/useRenderedPages";
import { downloadFile } from "./lib/files";
import { loadStoredGFonts, saveStoredGFont } from "./lib/customGFonts";
import { getPageMetrics } from "./lib/pagination";
import {
  arrangeManualPages,
  createManualPages,
  updatePlacementDirective,
} from "./lib/manualLayout";
import {
  loadStoredObject,
  loadStoredText,
  saveStoredValues,
} from "./lib/storage";
import { renderMarkdown } from "./markdown";
import { loadGFont } from "./plotter/gfont";
import { htmlToPlotterText } from "./plotter/richText";
import {
  analyzeNaturalness,
  naturalnessAutofix,
  profilePatch,
  DEFAULT_WRITING_CONFIG,
} from "./handwriting/profiles";

export default function App({ active = true }: { active?: boolean }) {
  const [workspaceMode, setWorkspaceMode] = useState(() => {
    try {
      const saved = sessionStorage.getItem("openhand.workspace");
      return ["workshop", "device"].includes(saved) ? saved : "document";
    } catch {
      return "document";
    }
  });
  const [markdown, setMarkdown] = useState(() =>
    loadStoredText(STORAGE_KEYS.markdown, SAMPLE_MARKDOWN),
  );
  const [texSource, setTexSource] = useState(() =>
    loadStoredText(STORAGE_KEYS.tex, SAMPLE_TEX),
  );
  const [sourceMode, setSourceMode] = useState(() =>
    loadStoredText(STORAGE_KEYS.sourceMode, "") === "tex" ? "tex" : "markdown",
  );
  const [settings, setSettings] = useState(() =>
    normalizeSettings(loadStoredObject(STORAGE_KEYS.settings, {})),
  );
  const [presets, setPresets] = useState(() =>
    loadStoredObject(STORAGE_KEYS.presets, {}),
  );
  const [activePreset, setActivePreset] = useState("");
  const [editorCollapsed, setEditorCollapsed] = useState(false);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [editorExpanded, setEditorExpanded] = useState(false);
  const [settingsCollapsed, setSettingsCollapsed] = useState(
    () => window.matchMedia("(max-width: 1180px)").matches,
  );
  const [recordingOpen, setRecordingOpen] = useState(false);
  const [viewMode, setViewMode] = useState("single");
  const [panelWidth, setPanelWidth] = usePanelWidth("openhand.settings-width");
  const [activeSheetIndex, setActiveSheetIndex] = useState(0);
  useEffect(() => {
    if (settings.writingStartEnabled) setActiveSheetIndex(settings.pageSize === "NotebookSpread" ? Math.floor(settings.writingStartPage / 2) : settings.writingStartPage);
  }, [settings.writingStartEnabled, settings.writingStartPage, settings.pageSize]);
  const [manualEditing, setManualEditing] = useState(false);
  const [manualLayouts, setManualLayouts] = useState(() =>
    loadStoredObject(STORAGE_KEYS.manualLayout, {}),
  );
  const [customPlotterFonts, setCustomPlotterFonts] = useState([]);
  const [customFontsReady, setCustomFontsReady] = useState(false);
  const [texRenderer, setTexRenderer] = useState(null);
  const [saveNotice, setSaveNotice] = useState(null);

  const showLocalSaveError = useCallback(() => {
    setSaveNotice({
      kind: "error",
      text: "Черновик не удалось сохранить локально. Освободите место в хранилище браузера.",
    });
  }, []);

  const textareaRef = useRef(null);
  const previewRef = useRef(null);
  const sourceImportRef = useRef(null);
  const settingsImportRef = useRef(null);

  useEffect(() => {
    const mediumWindow = window.matchMedia("(max-width: 1180px)");
    const collapseSettingsForNarrowWindow = (event) => {
      if (event.matches) setSettingsCollapsed(true);
    };
    mediumWindow.addEventListener("change", collapseSettingsForNarrowWindow);
    return () =>
      mediumWindow.removeEventListener(
        "change",
        collapseSettingsForNarrowWindow,
      );
  }, []);

  useEffect(() => {
    let timer = 0;
    const onSaveResult = (event) => {
      const result = event.detail || {};
      if (result.saved)
        setSaveNotice({ kind: "success", text: `Сохранено: ${result.name}` });
      else if (result.cancelled)
        setSaveNotice({ kind: "neutral", text: "Сохранение отменено" });
      else
        setSaveNotice({
          kind: "error",
          text:
            result.error || `Не удалось сохранить: ${result.name || "файл"}`,
        });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSaveNotice(null), 4200);
    };
    window.addEventListener("openhand:save-result", onSaveResult);
    return () => {
      window.removeEventListener("openhand:save-result", onSaveResult);
      window.clearTimeout(timer);
    };
  }, []);

  const activeSource = sourceMode === "tex" ? texSource : markdown;
  const plotterEnabled = settings.fontType === "plotter";
  const setActiveSource = useCallback(
    (value) => {
      if (sourceMode === "tex") setTexSource(value);
      else setMarkdown(value);
    },
    [sourceMode],
  );
  const updateSetting = useCallback((key, value) => {
    setSettings((current) => ({ ...current, [key]: value }));
  }, []);
  const updateSettings = useCallback((patch) => {
    setSettings((current) => ({ ...current, ...patch }));
  }, []);
  const updateFontSelection = useCallback(({ type, value }) => {
    setSettings((current) =>
      type === "plotter"
        ? { ...current, fontType: "plotter", plotterFontId: value }
        : { ...current, fontType: "screen", fontFamily: value },
    );
  }, []);
  const uploadCustomFont = useCallback(async (file) => {
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const font = await loadGFont(buffer, file.name);
      const record = await saveStoredGFont(file.name, buffer);
      const savedFont = {
        ...record,
        font,
        plotterFontId: `custom:${record.id}`,
      };
      setCustomPlotterFonts((current) => [
        savedFont,
        ...current.filter((item) => item.id !== record.id),
      ]);
      setSettings((current) => ({
        ...current,
        fontType: "plotter",
        plotterFontId: savedFont.plotterFontId,
      }));
    } catch (reason) {
      window.alert(
        reason instanceof Error ? reason.message : "Не удалось открыть шрифт.",
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadStoredGFonts()
      .then(async (records) => {
        const loaded = (
          await Promise.all(
            records.map(async (record) => {
              try {
                return {
                  ...record,
                  font: await loadGFont(record.buffer, record.name),
                  plotterFontId: `custom:${record.id}`,
                };
              } catch {
                return null;
              }
            }),
          )
        ).filter(Boolean);
        if (!cancelled) {
          setCustomPlotterFonts((current) =>
            [
              ...current,
              ...loaded.filter(
                (font) => !current.some((item) => item.id === font.id),
              ),
            ].sort((left, right) => right.updatedAt - left.updatedAt),
          );
        }
      })
      .catch(() => {
        if (!cancelled) setCustomPlotterFonts([]);
      })
      .finally(() => {
        if (!cancelled) setCustomFontsReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (sourceMode !== "tex" || texRenderer) return undefined;
    let cancelled = false;
    import("./tex").then(({ renderTex }) => {
      if (!cancelled) setTexRenderer(() => renderTex);
    });
    return () => {
      cancelled = true;
    };
  }, [sourceMode, texRenderer]);

  const customPlotterFont = useMemo(
    () =>
      customPlotterFonts.find(
        (item) => item.plotterFontId === settings.plotterFontId,
      ) || null,
    [customPlotterFonts, settings.plotterFontId],
  );

  useEffect(() => {
    if (
      customFontsReady &&
      settings.plotterFontId.startsWith("custom:") &&
      !customPlotterFont
    ) {
      setSettings((current) => ({
        ...current,
        fontType: "plotter",
        plotterFontId: DEFAULT_SETTINGS.plotterFontId,
      }));
    }
  }, [customFontsReady, customPlotterFont, settings.plotterFontId]);

  const metrics = useMemo(
    () => getPageMetrics(settings),
    [
      settings.pageSize,
      settings.pageOrientation,
      settings.marginTop,
      settings.marginLeft,
      settings.marginLeftEven,
      settings.marginBottom,
      settings.textWidth,
    ],
  );
  const selectedPool = useMemo(
    () =>
      settings.fontPool?.length ? settings.fontPool : [settings.fontFamily],
    [settings.fontPool, settings.fontFamily],
  );
  const calculationSettings = useMemo(
    () => ({
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      textWidth: settings.textWidth,
      lineHeight: settings.lineHeight,
      marginTop: settings.marginTop,
      writingStartEnabled: settings.writingStartEnabled,
      writingStartPage: settings.writingStartPage,
      writingStartPositions: settings.writingStartPositions,
      marginLeft: settings.marginLeft,
      marginLeftEven: settings.marginLeftEven,
      marginBottom: settings.marginBottom,
      pageSize: settings.pageSize,
      pageOrientation: settings.pageOrientation,
      seed: settings.seed,
      directionChance: settings.directionChance,
      wordFrequency: settings.wordFrequency,
      maxWordTilt: settings.maxWordTilt,
      maxLift: settings.maxLift,
      fontRandomization: settings.fontRandomization,
      maxLetterSpacing: settings.maxLetterSpacing,
      letterFrequency: settings.letterFrequency,
      maxLineDrift: settings.maxLineDrift,
      maxLineIndent: settings.maxLineIndent,
      trueHandwriting: settings.trueHandwriting,
      glyphVariation: settings.glyphVariation,
      connectionStrength: settings.connectionStrength,
      correctionChance: settings.correctionChance,
      pressureVariation: settings.pressureVariation,
      handwritingProfile: settings.handwritingProfile,
      authorSlant: settings.authorSlant,
      authorWidth: settings.authorWidth,
      authorRhythm: settings.authorRhythm,
      authorBaseline: settings.authorBaseline,
      wordSpacing: settings.wordSpacing,
      paragraphIndent: settings.paragraphIndent,
      paragraphGap: settings.paragraphGap,
      spaceVariation: settings.spaceVariation,
      wordCoherence: settings.wordCoherence,
      endCompression: settings.endCompression,
      lineFitCompression: settings.lineFitCompression,
      ascenderScale: settings.ascenderScale,
      descenderScale: settings.descenderScale,
      fatigueEnabled: settings.fatigueEnabled,
      fatigueStrength: settings.fatigueStrength,
    }),
    [
      settings.fontFamily,
      settings.fontSize,
      settings.textWidth,
      settings.lineHeight,
      settings.marginTop,
      settings.marginLeft,
      settings.marginLeftEven,
      settings.marginBottom,
      settings.pageSize,
      settings.writingStartEnabled,
    settings.writingStartPage,
    settings.writingStartPositions,
      settings.pageOrientation,
      settings.seed,
      settings.directionChance,
      settings.wordFrequency,
      settings.maxWordTilt,
      settings.maxLift,
      settings.fontRandomization,
      settings.maxLetterSpacing,
      settings.letterFrequency,
      settings.maxLineDrift,
      settings.maxLineIndent,
      settings.trueHandwriting,
      settings.glyphVariation,
      settings.connectionStrength,
      settings.correctionChance,
      settings.pressureVariation,
      settings.handwritingProfile,
      settings.authorSlant,
      settings.authorWidth,
      settings.authorRhythm,
      settings.authorBaseline,
      settings.wordSpacing,
      settings.paragraphIndent,
      settings.paragraphGap,
      settings.spaceVariation,
      settings.wordCoherence,
      settings.endCompression,
      settings.lineFitCompression,
      settings.ascenderScale,
      settings.descenderScale,
      settings.fatigueEnabled,
      settings.fatigueStrength,
    ],
  );
  const deferredSettings = useDebouncedValue(calculationSettings);
  const deferredMarkdown = useDebouncedValue(markdown, 90);
  const deferredTexSource = useDebouncedValue(texSource, 90);
  const deferredPool = useDebouncedValue(selectedPool);
  const calculationPending =
    deferredSettings !== calculationSettings ||
    deferredPool !== selectedPool ||
    (sourceMode === "tex" && !texRenderer) ||
    (sourceMode === "tex"
      ? deferredTexSource !== texSource
      : deferredMarkdown !== markdown);
  const layoutMetrics = useMemo(
    () => getPageMetrics(deferredSettings),
    [deferredSettings],
  );
  const renderSettings = useMemo(
    () => ({
      compactLayout: deferredSettings.compactLayout,
      seed: deferredSettings.seed,
      directionChance: deferredSettings.directionChance,
      wordFrequency: deferredSettings.wordFrequency,
      maxWordTilt: deferredSettings.maxWordTilt,
      maxLift: deferredSettings.maxLift,
      fontRandomization: deferredSettings.fontRandomization,
      maxLetterSpacing: deferredSettings.maxLetterSpacing,
      letterFrequency: deferredSettings.letterFrequency,
      maxLineDrift: deferredSettings.maxLineDrift,
      maxLineIndent: deferredSettings.maxLineIndent,
      trueHandwriting: deferredSettings.trueHandwriting,
      glyphVariation: deferredSettings.glyphVariation,
      connectionStrength: deferredSettings.connectionStrength,
      correctionChance: deferredSettings.correctionChance,
      pressureVariation: deferredSettings.pressureVariation,
      handwritingProfile: deferredSettings.handwritingProfile,
      authorSlant: deferredSettings.authorSlant,
      authorWidth: deferredSettings.authorWidth,
      authorRhythm: deferredSettings.authorRhythm,
      authorBaseline: deferredSettings.authorBaseline,
      wordSpacing: deferredSettings.wordSpacing,
      paragraphIndent: deferredSettings.paragraphIndent,
      paragraphGap: deferredSettings.paragraphGap,
      spaceVariation: deferredSettings.spaceVariation,
      wordCoherence: deferredSettings.wordCoherence,
      endCompression: deferredSettings.endCompression,
      lineFitCompression: deferredSettings.lineFitCompression,
      ascenderScale: deferredSettings.ascenderScale,
      descenderScale: deferredSettings.descenderScale,
      fatigueEnabled: deferredSettings.fatigueEnabled,
      fatigueStrength: deferredSettings.fatigueStrength,
    }),
    [deferredSettings],
  );
  const renderedHtml = useMemo(
    () =>
      sourceMode === "tex"
        ? texRenderer?.(deferredTexSource, renderSettings, deferredPool) || ""
        : renderMarkdown(deferredMarkdown, renderSettings, deferredPool),
    [
      sourceMode,
      deferredTexSource,
      deferredMarkdown,
      renderSettings,
      deferredPool,
      texRenderer,
    ],
  );
  const { pages, measureRef } = useRenderedPages(
    renderedHtml,
    deferredSettings,
  );
  const manualPages = useMemo(
    () => createManualPages(pages, plotterEnabled),
    [pages, plotterEnabled],
  );
  useEffect(() => {
    setManualLayouts((current) => {
      const next = { ...current };
      let changed = false;
      manualPages.forEach((blocks, originPage) => {
        blocks.forEach((block) => {
          if (!block.defaultLayout) return;
          const existing = next[originPage]?.[block.id];
          if (existing?.sourceLayoutKey === block.sourceLayoutKey) return;
          next[originPage] = { ...(next[originPage] || {}) };
          next[originPage][block.id] = {
            ...(existing || {}),
            ...block.defaultLayout,
            sourceLayoutKey: block.sourceLayoutKey,
            dirty: false,
          };
          changed = true;
        });
      });
      return changed ? next : current;
    });
  }, [manualPages]);
  const arrangedManualPages = useMemo(
    () => arrangeManualPages(manualPages, manualLayouts),
    [manualPages, manualLayouts],
  );
  const displayPages = useMemo(
    () =>
      Array.from(
        { length: arrangedManualPages.length },
        (_, index) => pages[index] || "",
      ),
    [arrangedManualPages.length, pages],
  );
  const setZoom = useCallback(
    (zoom) => updateSetting("zoom", zoom),
    [updateSetting],
  );

  useDocumentPersistence({
    markdown,
    texSource,
    sourceMode,
    settings,
    onSaveError: showLocalSaveError,
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (
        !saveStoredValues({
          [STORAGE_KEYS.manualLayout]: JSON.stringify(manualLayouts),
        })
      )
        showLocalSaveError();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [manualLayouts, showLocalSaveError]);
  const panHandlers = usePreviewInteractions({
    active: workspaceMode === "document",
    previewRef,
    zoom: settings.zoom,
    setZoom,
    viewMode,
    pageSize: settings.pageSize,
    layoutKey: editorCollapsed,
    sourceMode,
  });

  const sourceFile =
    sourceMode === "tex"
      ? { name: "document.tex", type: "application/x-tex;charset=utf-8" }
      : { name: "document.md", type: "text/markdown;charset=utf-8" };
  const downloadSource = useCallback(() => {
    downloadFile(sourceFile.name, activeSource, sourceFile.type);
  }, [activeSource, sourceFile.name, sourceFile.type]);

  useEffect(() => {
    const onShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        downloadSource();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [downloadSource]);

  const updatePageSize = (pageSize) => {
    setSettings((current) => {
      if (pageSize !== "NotebookSpread") return { ...current, pageSize };
      return {
        ...current,
        pageSize,
        pageOrientation: "landscape",
        marginTop: DEFAULT_SETTINGS.marginTop,
        marginLeft: 72,
        marginLeftEven: 72,
        marginBottom: 0,
        textWidth: Math.min(
          current.textWidth,
          Math.max(PAGE_SIZES[pageSize].width, PAGE_SIZES[pageSize].height) -
            144,
        ),
        fontSize: DEFAULT_SETTINGS.fontSize,
        lineHeight: DEFAULT_SETTINGS.lineHeight,
        ruledPaper: true,
      };
    });
  };

  const importSource = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const contents = await file.text();
    if (file.name.toLowerCase().endsWith(".tex")) {
      setTexSource(contents);
      setSourceMode("tex");
    } else {
      setMarkdown(contents);
      setSourceMode("markdown");
    }
    event.target.value = "";
  };

  const importSettingsFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const incoming = JSON.parse(await file.text());
      setSettings(normalizeSettings(incoming));
    } catch {
      alert("Не удалось прочитать JSON с настройками.");
    }
    event.target.value = "";
  };

  const savePreset = () => {
    const name = window
      .prompt("Название пресета:", activePreset || "Мой почерк")
      ?.trim();
    if (!name) return;
    const next = { ...presets, [name]: settings };
    setPresets(next);
    setActivePreset(name);
    if (!saveStoredValues({ [STORAGE_KEYS.presets]: JSON.stringify(next) }))
      showLocalSaveError();
  };

  const deletePreset = () => {
    if (!activePreset) return;
    const next = { ...presets };
    delete next[activePreset];
    setPresets(next);
    setActivePreset("");
    if (!saveStoredValues({ [STORAGE_KEYS.presets]: JSON.stringify(next) }))
      showLocalSaveError();
  };

  const selectPreset = (name) => {
    setActivePreset(name);
    if (name) setSettings(normalizeSettings(presets[name]));
  };

  const togglePoolFont = (family) => {
    const pool = settings.fontPool || [];
    updateSetting(
      "fontPool",
      pool.includes(family)
        ? pool.filter((item) => item !== family)
        : [...pool, family],
    );
  };

  const wordCount = activeSource.trim()
    ? activeSource.trim().split(/\s+/u).length
    : 0;
  const deferredActiveSource =
    sourceMode === "tex" ? deferredTexSource : deferredMarkdown;
  const naturalnessReport = useMemo(
    () => analyzeNaturalness(deferredActiveSource, settings),
    [
      deferredActiveSource,
      settings.glyphVariation,
      settings.pressureVariation,
      settings.authorRhythm,
      settings.connectionStrength,
      settings.fatigueEnabled,
    ],
  );
  const renderedPageTexts = useMemo(
    () =>
      plotterEnabled ? displayPages.map((html) => htmlToPlotterText(html)) : [],
    [displayPages, plotterEnabled],
  );
  const renderedDocumentText = useMemo(
    () => (plotterEnabled ? htmlToPlotterText(renderedHtml) : ""),
    [plotterEnabled, renderedHtml],
  );
  const plotterPageBlocks = useMemo(
    () =>
      arrangedManualPages.map((blocks) =>
        blocks.map((block) => ({
          ...block,
          layout: block.layout,
        })),
      ),
    [arrangedManualPages],
  );
  const hasIntentionalPlacement = useMemo(
    () =>
      plotterPageBlocks.some((blocks) =>
        blocks.some((block) => block.defaultLayout || block.layout?.dirty),
      ),
    [plotterPageBlocks],
  );
  const plotterPageTexts = useMemo(() => {
    if (!hasIntentionalPlacement) return [renderedDocumentText || activeSource];
    if (!renderedPageTexts.length) return [activeSource];
    // A page that lost or gained a moved block must not repeat its original text:
    // build it from the blocks that actually sit on it.
    return plotterPageBlocks.map((blocks, pageIndex) => {
      const unchanged =
        blocks.length === (manualPages[pageIndex]?.length || 0) &&
        blocks.every((block) => block.originPage === pageIndex);
      return unchanged
        ? renderedPageTexts[pageIndex] || ""
        : blocks.map((block) => block.text).filter(Boolean).join("\n\n");
    });
  }, [
    activeSource,
    hasIntentionalPlacement,
    manualPages,
    plotterPageBlocks,
    renderedDocumentText,
    renderedPageTexts,
  ]);
  const plotterLayoutBlocks = useMemo(
    () => (hasIntentionalPlacement ? plotterPageBlocks : [[]]),
    [hasIntentionalPlacement, plotterPageBlocks],
  );
  const plotterWorkspace = useIntegratedPlotter({
    enabled: plotterEnabled || workspaceMode !== "document",
    fontId: settings.plotterFontId,
    customFont: customPlotterFont,
    pageTexts: plotterPageTexts,
    pageBlocks: plotterLayoutBlocks,
    settings: deferredSettings,
    metrics: layoutMetrics,
    activeSheetIndex,
    onResetProgress: () => setActiveSheetIndex(0),
    pending: calculationPending,
  });
  useEffect(() => {
    if (plotterWorkspace.running) {
      setEditorExpanded(false);
      setManualEditing(false);
    }
    if (plotterWorkspace.plotter.printingSheet !== null)
      setActiveSheetIndex(plotterWorkspace.plotter.printingSheet);
  }, [plotterWorkspace.running, plotterWorkspace.plotter.printingSheet]);
  const updateManualBlock = useCallback((originPage, blockId, patch) => {
    setManualLayouts((current) => ({
      ...current,
      [originPage]: {
        ...(current[originPage] || {}),
        [blockId]: {
          ...(current[originPage]?.[blockId] || {}),
          ...patch,
          dirty: true,
        },
      },
    }));
  }, []);
  const measureManualBlocks = useCallback((pageIndex, measurements) => {
    setManualLayouts((current) => {
      const next = { ...current };
      let changed = false;
      Object.entries(
        measurements as Record<string, Record<string, any>>,
      ).forEach(([blockId, measurement]) => {
        const originPage = Number.isFinite(measurement.originPage)
          ? measurement.originPage
          : pageIndex;
        const pageLayout = { ...(next[originPage] || {}) };
        if (!pageLayout[blockId]) {
          const { originPage: ignored, ...geometry } = measurement;
          pageLayout[blockId] = {
            ...geometry,
            pageIndex,
            rotation: 0,
            align: "left",
            noWrap: false,
            dirty: false,
          };
          next[originPage] = pageLayout;
          changed = true;
        }
      });
      return changed ? next : current;
    });
  }, []);
  const resetManualBlock = useCallback((pageIndex, blockId) => {
    setManualLayouts((current) => {
      const pageLayout = { ...(current[pageIndex] || {}) };
      delete pageLayout[blockId];
      return { ...current, [pageIndex]: pageLayout };
    });
  }, []);
  const commitManualBlock = useCallback(
    (originPage, blockId, layout) => {
      if (sourceMode !== "markdown" || !blockId.startsWith("md-")) return;
      setMarkdown((current) =>
        updatePlacementDirective(current, blockId.slice(3), layout),
      );
    },
    [sourceMode],
  );

  useEffect(() => {
    const switchWorkspace = (event: Event) => {
      if (plotterWorkspace.running || plotterWorkspace.calibrationActive)
        return;
      const mode =
        ["workshop", "device"].includes((event as CustomEvent).detail) ? (event as CustomEvent).detail : "document";
      setWorkspaceMode(mode);
      try {
        sessionStorage.setItem("openhand.workspace", mode);
      } catch {
        /* optional */
      }
    };
    window.addEventListener("openhand:workspace", switchWorkspace);
    return () =>
      window.removeEventListener("openhand:workspace", switchWorkspace);
  }, [plotterWorkspace.running, plotterWorkspace.calibrationActive]);

  useEffect(() => {
    if (!active) return;
    const publish = () => window.dispatchEvent(new CustomEvent("openhand:menu-state", { detail: {
      workspace: workspaceMode, editor: !editorCollapsed, settings: !settingsCollapsed,
      locked: plotterWorkspace.running || plotterWorkspace.calibrationActive,
    } }));
    const command = (event: Event) => {
      const action = (event as CustomEvent).detail;
      if (plotterWorkspace.running || plotterWorkspace.calibrationActive) return;
      if (action === "editor") setEditorCollapsed(value => !value);
      if (action === "settings") setSettingsCollapsed(value => !value);
    };
    publish();
    window.addEventListener("focus", publish);
    window.addEventListener("openhand:menu-command", command);
    return () => { window.removeEventListener("focus", publish); window.removeEventListener("openhand:menu-command", command); };
  }, [active, workspaceMode, editorCollapsed, settingsCollapsed, plotterWorkspace.running, plotterWorkspace.calibrationActive]);

  const headerLocked =
    plotterWorkspace.running || plotterWorkspace.calibrationActive;
  const recordingVisible =
    plotterEnabled && (recordingOpen || plotterWorkspace.running);
  const rightPanelOpen = recordingVisible || !settingsCollapsed;
  const downloadGcode = () => {
    const job = plotterWorkspace.createJob();
    const profile = plotterWorkspace.config.profile;
    downloadFile(
      `openhand-page-${plotterWorkspace.activeIndex + 1}.${profile === "ebb" ? "ebb.txt" : "gcode"}`,
      serializePlotterGcode(job.commands, plotterWorkspace.config),
      "text/plain;charset=utf-8",
    );
  };
  const documentActions = workspaceMode === "document" && (
    <>
      <MenuButton
        label="Экспорт"
        icon="export"
        align="end"
        disabled={plotterWorkspace.running}
        items={[
          { label: "Печать или PDF…", onSelect: requestPrint },
          {
            label: "G-code текущего листа",
            onSelect: downloadGcode,
            disabled:
              !plotterEnabled ||
              !plotterWorkspace.job.commands.length ||
              plotterWorkspace.busy,
            hint: "Доступно для однолинейного GFont",
          },
          {
            label: `Исходник .${sourceMode === "tex" ? "tex" : "md"}`,
            onSelect: downloadSource,
          },
        ]}
      />
      <button
        type="button"
        className="oh-button is-primary"
        aria-pressed={recordingVisible}
        disabled={!plotterEnabled || plotterWorkspace.running}
        title={
          plotterEnabled
            ? "Подготовить и запустить запись на плоттере"
            : "Для записи пером выберите однолинейный GFont"
        }
        onClick={() => setRecordingOpen((value) => !value)}
      >
        <Icon name="pen" />
        <span>Записать на бумаге</span>
      </button>
    </>
  );

  return (
    <div
      className={`app with-workspace-nav oh-shell ${editorCollapsed ? "editor-collapsed" : ""} ${rightPanelOpen ? "" : "settings-collapsed"}`}
    >
      {saveNotice && (
        <div className={`save-notice ${saveNotice.kind}`} role="status">
          {saveNotice.text}
        </div>
      )}
      <style>{`@page { size: ${metrics.width}px ${metrics.height}px; margin: 0; }`}</style>
      <AppHeader
        workspaceMode={workspaceMode}
        locked={headerLocked}
        plotterStatus={plotterWorkspace.plotter.status}
        onStop={plotterWorkspace.stop}
        setToolbarHost={setToolbarHost}
        actions={documentActions}
      />
      {active && <EmergencyStopNotice workspace={plotterWorkspace} />}
      {workspaceMode === "device" ? (
        <PlotterDevicePage workspace={plotterWorkspace} />
      ) : workspaceMode === "workshop" ? (
        <PlotterWorkshop
          workspace={plotterWorkspace}
          toolbarHost={toolbarHost}
          customFonts={customPlotterFonts}
        />
      ) : (
        <div className="workspace" style={{ "--settings-panel-size": `min(${panelWidth}px, 65vw)` } as React.CSSProperties}>
          {rightPanelOpen && <PanelResizeHandle className="document-resize-handle" width={panelWidth} onChange={setPanelWidth} />}
          <EditorPanel
            locked={plotterWorkspace.running}
            sourceMode={sourceMode}
            setSourceMode={setSourceMode}
            activeSource={activeSource}
            setActiveSource={setActiveSource}
            textareaRef={textareaRef}
            wordCount={wordCount}
            characterCount={activeSource.length}
            expanded={editorExpanded}
            setExpanded={setEditorExpanded}
            showPreview={() => setEditorCollapsed(true)}
            openSource={() => sourceImportRef.current?.click()}
            downloadSource={downloadSource}
          />
          <PreviewPanel
            onWritingStartChange={(sheet, top) => {
              if (plotterWorkspace.running) return;
              setActiveSheetIndex(settings.pageSize === "NotebookSpread" ? Math.floor(sheet / 2) : sheet);
              setSettings((current) => {
                return { ...current, writingStartEnabled: top !== null,
                  writingStartPage: top === null ? 0 : sheet,
                  writingStartPositions: top === null ? {} : { [sheet]: top } };
              });
            }}
            pages={displayPages}
            setZoom={setZoom}
            manualPages={arrangedManualPages}
            manualEditing={manualEditing}
            setManualEditing={setManualEditing}
            onUpdateManualBlock={updateManualBlock}
            onCommitManualBlock={commitManualBlock}
            onMeasureManualBlocks={measureManualBlocks}
            onResetManualBlock={resetManualBlock}
            settings={settings}
            metrics={metrics}
            viewMode={viewMode}
            setViewMode={setViewMode}
            editorCollapsed={editorCollapsed}
            setEditorCollapsed={setEditorCollapsed}
            rightPanelOpen={rightPanelOpen}
            toggleRightPanel={() => {
              if (recordingVisible) {
                if (!plotterWorkspace.running) setRecordingOpen(false);
                return;
              }
              setSettingsCollapsed((value) => !value);
            }}
            reshuffle={() =>
              updateSetting("seed", Math.floor(Math.random() * 999999))
            }
            previewRef={previewRef}
            measureRef={measureRef}
            panHandlers={{
              onPointerDown: panHandlers.beginPan,
              onPointerMove: panHandlers.movePan,
              onPointerUp: panHandlers.endPan,
              onPointerCancel: panHandlers.endPan,
            }}
            plotterWorkspace={plotterWorkspace}
            activeSheetIndex={activeSheetIndex}
            onActiveSheetChange={setActiveSheetIndex}
          />
          {recordingVisible ? (
            <PlotterFooter
              workspace={plotterWorkspace}
              onClose={() => setRecordingOpen(false)}
            />
          ) : (
          <SettingsPanel
            settings={settings}
            metrics={metrics}
            updateSetting={updateSetting}
            updateFontSelection={updateFontSelection}
            customPlotterFonts={customPlotterFonts}
            uploadCustomFont={uploadCustomFont}
            updatePageSize={updatePageSize}
            resetSettings={() => setSettings({ ...DEFAULT_SETTINGS })}
            togglePoolFont={togglePoolFont}
            presets={presets}
            activePreset={activePreset}
            selectPreset={selectPreset}
            savePreset={savePreset}
            deletePreset={deletePreset}
            exportSettings={() =>
              downloadFile(
                "handwriting-settings.json",
                JSON.stringify(settings, null, 2),
                "application/json",
              )
            }
            importSettings={() => settingsImportRef.current?.click()}
            plotterWorkspace={plotterWorkspace}
            naturalnessReport={naturalnessReport}
            applyNaturalnessFix={() =>
              updateSettings(naturalnessAutofix(settings))
            }
            applyHandwritingProfile={(profileId) => {
              if (plotterWorkspace.running || plotterWorkspace.calibrationActive ||
                  plotterWorkspace.plotter.operationBusy || plotterWorkspace.plotter.status === "connecting") return;
              updateSettings(profilePatch(profileId));
              if (profileId === "pavelNotes") {
                Object.entries(DEFAULT_WRITING_CONFIG).forEach(([key, value]) =>
                  plotterWorkspace.updateConfig(key, value));
              }
            }}
            closeSettings={() => setSettingsCollapsed(true)}
            settingsCollapsed={settingsCollapsed}
          />
          )}
        </div>
      )}

      <input
        ref={sourceImportRef}
        type="file"
        accept=".md,.markdown,.txt,.tex,text/markdown,text/plain,application/x-tex"
        hidden
        onChange={importSource}
      />
      <input
        ref={settingsImportRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={importSettingsFile}
      />
    </div>
  );
}
