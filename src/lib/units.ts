import type { Nm, Pt } from '../types';

/** 1 mm = 1_000_000 nm */
export const NM_PER_MM = 1_000_000;
/** 1 mil = 25_400 nm (1 mil = 0.0254 mm) */
export const NM_PER_MIL = 25_400;

export const mm = (v: number): Nm => Math.round(v * NM_PER_MM);
export const mil = (v: number): Nm => Math.round(v * NM_PER_MIL);
export const toMm = (v: Nm): number => v / NM_PER_MM;
export const toMil = (v: Nm): number => v / NM_PER_MIL;
export const ptFromMm = (x: number, y: number): Pt => ({ x: mm(x), y: mm(y) });

/** Форматирование координаты в mm для отображения */
export const fmtMm = (v: Nm, digits = 3): string => toMm(v).toFixed(digits);
/** Форматирование как "12.500 mm / 49.2 mil" */
export const fmtMmMil = (v: Nm): string =>
  `${toMm(v).toFixed(3)} mm / ${toMil(v).toFixed(1)} mil`;

export const TRACK_WIDTHS: { label: string; value: Nm }[] = [
  { label: '10 mil', value: mil(10) },
  { label: '20 mil', value: mil(20) },
  { label: '40 mil', value: mil(40) },
];

export const GRID_STEPS: { label: string; value: Nm }[] = [
  { label: '0.1 mm', value: mm(0.1) },
  { label: '0.5 mm', value: mm(0.5) },
  { label: '1.0 mm', value: mm(1.0) },
];

export const DRC_CLEARANCE: Nm = mil(6);
export const DRC_MIN_TRACK_WIDTH: Nm = mil(6);

/** Уникальный идентификатор */
export const uid = (prefix = 'id'): string =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
