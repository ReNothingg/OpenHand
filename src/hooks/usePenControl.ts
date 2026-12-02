import { COORDINATE_FRAME_VERSION } from "../plotter/coordinateFrame";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPenCommand, createPenJogCommands, createPenReferenceCommands } from "../plotter/job";
import { normalizePlotterConfig } from "../plotter/profiles";
import { automaticPenUpPosition, clearPenSetup, DEFAULT_PEN_CLEARANCE_MM, DEFAULT_PEN_PRESSURE_MM, hasVerifiedPenPositions, penGeometry, penTestDelta, PEN_TEST_STEP_MM, MAX_PEN_JOG_MM, PEN_HEIGHT_RANGE_MM, PEN_HEIGHT_STEP_MM, PEN_HEIGHT_SPEED_MM_MIN, savePenPosition, withPenGeometry, type PenGeometry } from "../plotter/penLift";
import { contactFromLadder, contactLadderCommands, testStrokeCommands } from "../plotter/penSetup";

type Config = ReturnType<typeof normalizePlotterConfig>;
type Snapshot = { context: string; referenced: boolean; position: number | null };
type Ladder = { context: string; revision: number; step: number };
type Options = {
  config: Config;
  profileId: string;
  connected: boolean;
  running: boolean;
  stopped: boolean;
  controllerEpoch: number;
  controllerPenKey: string | null;
  machineState?: string;
  statusReceivedAt?: number;
  setConfig: (update: (config: Config) => Config) => void;
  sendCommands: (commands: string[], options?: { waitForMotion?: boolean }) => Promise<unknown>;
};

/** Session-only pose. Profile values never imply a known physical position. */
export function usePenControl(options: Options) {
  const context = JSON.stringify([COORDINATE_FRAME_VERSION, options.profileId, options.connected, options.controllerEpoch,
    options.config.profile, options.config.penMode, options.config.zUpDirection, options.controllerPenKey]);
  const current = useRef({ ...options, context });
  current.current = { ...options, context };
  const revision = useRef(0);
  const inflight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>({ context, referenced: false, position: null });
  const [ladder, setLadder] = useState<Ladder | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [heightMoving, setHeightMoving] = useState(false);
  const heightPosition = useRef<number | null>(null);
  const heightTarget = useRef<number | null>(null);
  const heightMotion = useRef(false);
  const snapshotRef = useRef(snapshot);
  const publish = useCallback((next: Snapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);
  const clearHeight = useCallback(() => {
    heightPosition.current = null;
    heightTarget.current = null;
    setHeight(null);
  }, []);
  const cancelHeight = useCallback(() => { heightTarget.current = null; }, []);
  const invalidate = useCallback(() => {
    ++revision.current;
    clearHeight();
    publish({ context: current.current.context, referenced: false, position: null });
  }, [clearHeight, publish]);
  const forgetPosition = useCallback(() => {
    ++revision.current;
    clearHeight();
    const state = snapshotRef.current;
    publish({ context: current.current.context, referenced: state.context === current.current.context && state.referenced, position: null });
  }, [clearHeight, publish]);
  useEffect(() => { invalidate(); }, [context, invalidate]);
  useEffect(() => {
    if (options.stopped || options.machineState === "Alarm") invalidate();
    else if (options.running) forgetPosition();
  }, [options.stopped, options.machineState, options.running, invalidate, forgetPosition]);
  useEffect(() => () => { ++revision.current; }, []);

  const state = snapshot.context === context ? snapshot : { context, referenced: false, position: null };
  const ensureIdle = useCallback((requiresConnection = true) => {
    const live = current.current;
    if (inflight.current || live.running) throw new Error("Дождитесь завершения движения или нажмите СТОП.");
    if (requiresConnection && !live.connected) throw new Error("Подключите плоттер.");
    if (requiresConnection && live.stopped) throw new Error("СТОП: сначала разрешите управление.");
    if (requiresConnection && live.config.profile === "grbl" &&
        (live.machineState !== "Idle" || !live.statusReceivedAt || Date.now() - live.statusReceivedAt > 3000))
      throw new Error("Дождитесь свежего ответа Idle от контроллера. При Alarm сначала устраните его причину.");
    return live;
  }, []);
  const pose = useCallback(() => {
    const state = snapshotRef.current;
    return state.context === current.current.context ? state : { context: current.current.context, referenced: false, position: null };
  }, []);
  const operate = useCallback(async (action: (live: typeof current.current, commit: (position: number | null) => void) => Promise<void>) => {
    const live = ensureIdle();
    const token = revision.current;
    inflight.current = true;
    setBusy(true);
    const commit = (position: number | null) => {
      if (token !== revision.current || live.context !== current.current.context || current.current.stopped)
        throw new Error("Операция отменена. Текущее положение пера неизвестно.");
      publish({ context: live.context, referenced: true, position });
    };
    try { await action(live, commit); }
    catch (error) { invalidate(); throw error; }
    finally { inflight.current = false; setBusy(false); }
  }, [ensureIdle, invalidate, publish]);

  const begin = useCallback(() => operate(async (live, commit) => {
    if (!["stepper", "estepper"].includes(live.config.penMode)) throw new Error("Выберите шаговый механизм пера.");
    if (!live.controllerPenKey) throw new Error("Дождитесь чтения параметров контроллера перед настройкой пера.");
    const setup = clearPenSetup({ ...live.config, penControllerKey: live.controllerPenKey });
    await live.sendCommands(createPenReferenceCommands(setup, "up"));
    commit(0);
    live.setConfig(() => setup);
  }), [operate]);
  const reference = useCallback((position: "up" | "down") => operate(async (live, commit) => {
    if (!hasVerifiedPenPositions(live.config, live.controllerPenKey)) throw new Error("Сначала сохраните два положения пера.");
    await live.sendCommands(createPenReferenceCommands(live.config, position));
    commit(position === "up" ? automaticPenUpPosition(live.config) : live.config.zDown);
    clearHeight();
  }), [clearHeight, operate]);
  const jog = useCallback((up: boolean, distance = PEN_TEST_STEP_MM) => operate(async (live, commit) => {
    if (!Number.isFinite(distance) || distance < 0.01 || distance > MAX_PEN_JOG_MM)
      throw new Error("Для настройки доступен один шаг от 0,01 до 1 мм.");
    if (!["stepper", "estepper"].includes(live.config.penMode)) throw new Error("Короткий шаг доступен для шагового пера Z/E.");
    let before = pose();
    if (!before.referenced || before.position === null) {
      if (!live.controllerPenKey) throw new Error("Дождитесь чтения параметров контроллера перед настройкой пера.");
      await live.sendCommands([...createPenReferenceCommands({ ...live.config, zDown: 0, zUp: 0, zContact: null }, "down")]);
      commit(0);
      before = { context: live.context, referenced: true, position: 0 };
    }
    const position = Number((before.position! + distance * live.config.zUpDirection * (up ? 1 : -1)).toFixed(3));
    if (position < -50 || position > 50) throw new Error("Достигнут предел диапазона настройки пера.");
    await live.sendCommands(createPenJogCommands(up, distance, live.config), { waitForMotion: true });
    commit(position);
  }), [operate, pose]);
  const moveHeight = useCallback(async (target: number) => {
    if (!Number.isFinite(target) || Math.abs(target) > PEN_HEIGHT_RANGE_MM)
      throw new Error(`Доступный ход пера от −${PEN_HEIGHT_RANGE_MM} до +${PEN_HEIGHT_RANGE_MM} мм.`);
    const snapped = Number((Math.round(target / PEN_HEIGHT_STEP_MM) * PEN_HEIGHT_STEP_MM).toFixed(3));
    if (heightMotion.current) {
      if (heightPosition.current === null) return;
      heightTarget.current = snapped;
      setHeight(snapped);
      return;
    }
    if (snapped === (heightPosition.current ?? 0)) return;
    await operate(async (live, commit) => {
      if (!live.controllerPenKey) throw new Error("Дождитесь чтения параметров контроллера перед настройкой пера.");
      const token = revision.current;
      let position = heightPosition.current ?? 0;
      let penPosition = pose().position;
      heightPosition.current = position;
      heightTarget.current = snapped;
      heightMotion.current = true;
      setHeight(snapped);
      setHeightMoving(true);
      setLadder(null);
      try {
        while (heightTarget.current !== null && heightTarget.current !== position) {
          const delta = heightTarget.current - position;
          const distance = Number(Math.min(Math.abs(delta), MAX_PEN_JOG_MM).toFixed(3));
          await live.sendCommands(createPenJogCommands(delta > 0, distance, live.config, PEN_HEIGHT_SPEED_MM_MIN), { waitForMotion: true });
          if (token !== revision.current || live.context !== current.current.context || current.current.stopped)
            throw new DOMException("Настройка пера прервана.", "AbortError");
          position = Number((position + Math.sign(delta) * distance).toFixed(3));
          heightPosition.current = position;
          if (penPosition !== null) {
            penPosition = Number((penPosition + Math.sign(delta) * distance * live.config.zUpDirection).toFixed(3));
            commit(penPosition);
          }
        }
        setHeight(position);
      } finally {
        heightTarget.current = null;
        heightMotion.current = false;
        setHeightMoving(false);
      }
    });
  }, [operate, pose]);
  const moveSaved = useCallback((up: boolean) => operate(async (live, commit) => {
    if (!hasVerifiedPenPositions(live.config, live.controllerPenKey) || !pose().referenced)
      throw new Error("Сначала сохраните две высоты и укажите текущее положение пера.");
    await live.sendCommands(createPenCommand(up, live.config), { waitForMotion: true });
    commit(up ? automaticPenUpPosition(live.config) : live.config.zDown);
    clearHeight();
  }), [clearHeight, operate, pose]);
  const save = useCallback((up: boolean) => {
    const live = ensureIdle();
    const before = pose();
    if (!before.referenced || before.position === null) throw new Error("Сначала начните настройку в текущем положении.");
    const next = savePenPosition(live.config, up, before.position);
    live.setConfig(() => next);
  }, [ensureIdle, pose]);
  const reset = useCallback(() => {
    const live = ensureIdle(false);
    invalidate();
    setLadder(null);
    live.setConfig(clearPenSetup);
  }, [ensureIdle, invalidate]);

  const geometryFor = (config: Config, patch: Partial<PenGeometry> = {}): PenGeometry => {
    const saved = penGeometry(config);
    return {
      contact: 0,
      pressure: patch.pressure ?? saved?.pressure ?? DEFAULT_PEN_PRESSURE_MM,
      clearance: patch.clearance ?? saved?.clearance ?? DEFAULT_PEN_CLEARANCE_MM,
    };
  };
  const confirmContact = useCallback(() => operate(async (live, commit) => {
    if (!["stepper", "estepper"].includes(live.config.penMode)) throw new Error("Выберите шаговый механизм пера.");
    if (!live.controllerPenKey) throw new Error("Дождитесь чтения параметров контроллера перед настройкой пера.");
    const next = withPenGeometry(live.config, geometryFor(live.config), live.controllerPenKey);
    await live.sendCommands([...createPenReferenceCommands({ ...next, zDown: 0 }, "down")]);
    commit(0);
    live.setConfig(() => next);
    setLadder(null);
  }), [operate]);
  const runLadder = useCallback((step: number) => operate(async (live, commit) => {
    if (!live.controllerPenKey) throw new Error("Дождитесь чтения параметров контроллера перед настройкой пера.");
    const commands = contactLadderCommands(live.config, step);
    await live.sendCommands([...createPenReferenceCommands({ ...live.config, zDown: 0, zUp: 0, zContact: null }, "down")]);
    commit(0);
    await live.sendCommands(commands, { waitForMotion: true });
    commit(0);
    setLadder({ context: live.context, revision: revision.current, step });
    clearHeight();
  }), [clearHeight, operate]);
  const applyLadder = useCallback((firstInkIndex: number) => operate(async (live, commit) => {
    const measured = ladder;
    const state = pose();
    if (!measured || measured.context !== live.context || measured.revision !== revision.current || !state.referenced || state.position !== 0)
      throw new Error("Перо сдвинулось после лесенки. Повторите её.");
    const depth = contactFromLadder(measured.step, firstInkIndex);
    const above = Number((depth * live.config.zUpDirection).toFixed(3));
    const next = withPenGeometry(live.config, geometryFor(live.config), live.controllerPenKey);
    await live.sendCommands([`G92${live.config.penMode === "estepper" ? "E" : "Z"}${above}`]);
    commit(above);
    live.setConfig(() => next);
    setLadder(null);
  }), [operate, ladder, pose]);
  const adjustGeometry = useCallback((patch: Partial<PenGeometry>) => {
    const live = ensureIdle(false);
    if (!penGeometry(live.config)) throw new Error("Сначала найдите касание бумаги.");
    if (!hasVerifiedPenPositions(live.config, live.controllerPenKey)) throw new Error("Сначала найдите касание бумаги с подключённым плоттером.");
    live.setConfig(() => withPenGeometry(live.config, { ...geometryFor(live.config, patch), contact: penGeometry(live.config)!.contact }, live.controllerPenKey));
  }, [ensureIdle]);
  const testStroke = useCallback(() => operate(async (live, commit) => {
    if (!hasVerifiedPenPositions(live.config, live.controllerPenKey) || !penGeometry(live.config))
      throw new Error("Сначала найдите касание бумаги.");
    const state = pose();
    if (!state.referenced || state.position === null) throw new Error("Высота пера неизвестна. Поднимите перо кнопкой выше.");
    const { commands, endHeight } = testStrokeCommands(live.config, state.position);
    await live.sendCommands(commands, { waitForMotion: true });
    commit(endHeight);
    clearHeight();
  }), [clearHeight, operate, pose]);
  const test = useCallback((up: boolean, value?: number) => operate(async (live, commit) => {
    const stepper = ["stepper", "estepper"].includes(live.config.penMode);
    const key = stepper ? (up ? "zUp" : "zDown") : (up ? "penUp" : "penDown");
    const next = normalizePlotterConfig({ ...live.config, [key]: value ?? live.config[key] });
    if (value !== undefined && (!Number.isFinite(value) || next[key] !== value)) throw new Error("Значение вне допустимого диапазона.");
    if (stepper) {
      const before = pose();
      if (!before.referenced || before.position === null) throw new Error("Сначала начните настройку в текущем положении.");
      const delta = penTestDelta(before.position, next[key]);
      if (delta) await live.sendCommands(createPenJogCommands(Math.sign(delta) === next.zUpDirection, Math.abs(delta), next), { waitForMotion: true });
      commit(Number((before.position + delta).toFixed(3)));
    } else {
      await live.sendCommands(createPenCommand(up, next), { waitForMotion: true });
      commit(null);
    }
    live.setConfig(() => next);
  }), [operate, pose]);

  const ladderReady = Boolean(ladder && ladder.context === context && ladder.revision === revision.current && state.referenced && state.position === 0);
  return { busy, moveSaved, referenced: state.referenced, position: state.position, begin, reference, jog, save, reset, test, invalidate, forgetPosition,
    height, heightMoving, moveHeight, cancelHeight, confirmContact, runLadder, applyLadder, adjustGeometry, testStroke, ladderStep: ladderReady ? ladder!.step : null };
}
