// The supplied GRBL profile starts with a conservative 3 mm lift. Users may
// increase it within their two saved physical positions after checking travel.
export const DEFAULT_AUTOMATIC_PEN_LIFT_MM = 3;
export const MAX_AUTOMATIC_PEN_LIFT_MM = 15;
export const MAX_GRBL_PEN_SPEED_MM_MIN = 1000;
export const MAX_REQUESTED_PEN_SPEED_MM_MIN = 10000;

export function automaticPenSpeed(config: { profile?: string; zSpeed: number }): number {
  if (config.profile !== "grbl") return config.zSpeed;
  // Saved 1–3000 settings retain the old GRBL speed cap. A value above 3000
  // explicitly opts in to faster Z motion, up to the limit shown in the UI.
  return config.zSpeed > 3000
    ? Math.min(config.zSpeed, MAX_REQUESTED_PEN_SPEED_MM_MIN)
    : Math.min(config.zSpeed, MAX_GRBL_PEN_SPEED_MM_MIN);
}

export function automaticPenUpPosition(config: { zUp: number; zDown: number; profile?: string; maxAutomaticPenLift?: number }): number {
  const delta = config.zUp - config.zDown;
  if (config.profile !== "grbl") return config.zUp;
  const requested = Number(config.maxAutomaticPenLift);
  const limit = Number.isFinite(requested) && requested >= 0.1
    ? Math.min(requested, MAX_AUTOMATIC_PEN_LIFT_MM)
    : DEFAULT_AUTOMATIC_PEN_LIFT_MM;
  return Number((config.zDown + Math.sign(delta) * Math.min(Math.abs(delta), limit)).toFixed(3));
}

export function penLiftDistance(config: { zUp: number; zDown: number; profile?: string; maxAutomaticPenLift?: number }): number {
  return Number(Math.abs(automaticPenUpPosition(config) - config.zDown).toFixed(3));
}

export function penTravelSeconds(config: { zUp: number; zDown: number; zSpeed: number; penMode: string }): number {
  if (!["stepper", "estepper"].includes(config.penMode)) return 0;
  const speed = Number(automaticPenSpeed(config));
  const distance = penLiftDistance(config);
  return Number.isFinite(speed) && speed > 0 && Number.isFinite(distance) ? distance * 60 / speed : 0;
}

export const PEN_TEST_STEP_MM = 0.1;
export const PEN_JOG_STEPS_MM = [0.1, 0.25, 0.5, 1] as const;
export const MAX_PEN_JOG_MM = 1;
export const PEN_HEIGHT_RANGE_MM = 15;
export const PEN_HEIGHT_STEP_MM = 0.1;
export const PEN_HEIGHT_SPEED_MM_MIN = 180;

export function normalizePenJogStep(value: unknown): number {
  return typeof value === "number" && PEN_JOG_STEPS_MM.some(step => step === value) ? value : PEN_TEST_STEP_MM;
}

export function penPositionKey(config: any, up: boolean): string {
  return `${config.profile}:${config.penMode}:${config.penControllerKey || ""}:${config.zUpDirection}:${up ? config.zUp : config.zDown}`;
}

export function hasVerifiedPenPositions(config: any, controllerKey?: string | null): boolean {
  if (!["stepper", "estepper"].includes(config.penMode)) return true;
  if (config.profile === "grbl" && controllerKey !== undefined && (controllerKey === null || config.penControllerKey !== controllerKey)) return false;
  return Number.isFinite(config.zUp) && Number.isFinite(config.zDown)
    && (config.zUp - config.zDown) * config.zUpDirection > 0
    && config.penVerifiedUp === penPositionKey(config, true)
    && config.penVerifiedDown === penPositionKey(config, false);
}

export function penTestDelta(current: number, target: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(target))
    throw new Error("Текущее положение пера неизвестно. Сначала укажите его во вкладке «Плоттер».");
  return Number(Math.max(-PEN_TEST_STEP_MM, Math.min(PEN_TEST_STEP_MM, target - current)).toFixed(3));
}

export function clearPenSetup(config: any) {
  return { ...config, zUp: 0, zDown: 0, zContact: null, penVerifiedUp: "", penVerifiedDown: "" };
}

export const DEFAULT_PEN_PRESSURE_MM = 0.3;
export const DEFAULT_PEN_CLEARANCE_MM = 2.5;
export const MAX_PEN_PRESS_MM = 1;
export const MIN_PEN_CLEARANCE_MM = 0.5;
export const MAX_PEN_CLEARANCE_MM = 10;

export type PenGeometry = { contact: number; pressure: number; clearance: number };

export function penGeometry(config: any): PenGeometry | null {
  const contact = Number(config.zContact);
  if (config.zContact === null || config.zContact === undefined || !Number.isFinite(contact)) return null;
  const up = config.zUpDirection === 1 ? 1 : -1;
  const pressure = (contact - config.zDown) * up;
  const clearance = (config.zUp - contact) * up;
  if (!(pressure >= -1e-6) || !(clearance > 0)) return null;
  return { contact, pressure: Number(Math.max(0, pressure).toFixed(3)), clearance: Number(clearance.toFixed(3)) };
}

export function withPenGeometry(config: any, geometry: PenGeometry, controllerKey?: string | null) {
  const up = config.zUpDirection === 1 ? 1 : -1;
  const pressure = Math.max(0, Math.min(MAX_PEN_PRESS_MM, geometry.pressure));
  const clearance = Math.max(MIN_PEN_CLEARANCE_MM, Math.min(MAX_PEN_CLEARANCE_MM, geometry.clearance));
  const round = (value: number) => Number(value.toFixed(3));
  const next = {
    ...config,
    penControllerKey: controllerKey ?? config.penControllerKey,
    zContact: round(geometry.contact),
    zDown: round(geometry.contact - up * pressure),
    zUp: round(geometry.contact + up * clearance),
    maxAutomaticPenLift: Math.min(MAX_AUTOMATIC_PEN_LIFT_MM, round(pressure + clearance)),
  };
  return { ...next, penVerifiedUp: penPositionKey(next, true), penVerifiedDown: penPositionKey(next, false) };
}

export function savePenPosition<T extends { zUp: number; zDown: number; zUpDirection: number; penVerifiedUp?: string; penVerifiedDown?: string }>(config: T, up: boolean, position: number): T {
  if (!Number.isFinite(position) || position < -50 || position > 50) throw new Error("Положение вне диапазона настройки пера.");
  const otherVerified = config[up ? "penVerifiedDown" : "penVerifiedUp"] === penPositionKey(config, !up);
  const next = { ...config, [up ? "zUp" : "zDown"]: position, zContact: null };
  if (otherVerified && (next.zUp - next.zDown) * next.zUpDirection <= 0)
    throw new Error("Верхнее положение должно быть выше нижнего. Проверьте направление стрелок и подведите перо коротким шагом.");
  return { ...next, [up ? "penVerifiedUp" : "penVerifiedDown"]: penPositionKey(next, up) };
}
