import { getFootprint } from './library';
import { rotate90 } from './geometry';
import type { RotatedRect, Primitive } from './geometry';
import type { Nm, Pt, PlacedComponent, Pad, Rotation, SilkLine, SilkCircle } from '../types';

/** Абсолютные (мировые) координаты вывода компонента */
export function padAbsPosition(comp: PlacedComponent, pad: Pad): Pt {
  const [rx, ry] = rotate90(pad.x, pad.y, comp.rotation);
  return { x: comp.x + rx, y: comp.y + ry };
}

/** Эффективный размер площадки с учётом поворота (кратен 90°) */
export function padEffectiveSize(pad: Pad, rotation: Rotation): { w: Nm; h: Nm } {
  const rot = ((rotation % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? { w: pad.h, h: pad.w } : { w: pad.w, h: pad.h };
}

/** Примитивы вывода в мировых координатах (для DRC) */
export function padPrimitive(comp: PlacedComponent, pad: Pad): Primitive {
  const pos = padAbsPosition(comp, pad);
  if (pad.shape === 'circle') {
    return { kind: 'circle', x: pos.x, y: pos.y, r: pad.w / 2 };
  }
  const { w, h } = padEffectiveSize(pad, comp.rotation);
  const rect: RotatedRect = { cx: pos.x, cy: pos.y, w, h, rot: (comp.rotation * Math.PI) / 180 };
  return { kind: 'rect', rect };
}

/** Примитивы всех выводов компонента */
export function componentPadPrimitives(comp: PlacedComponent): { pad: Pad; prim: Primitive; pos: Pt }[] {
  const fp = getFootprint(comp.footprintId);
  return fp.pads.map((pad) => {
    const pos = padAbsPosition(comp, pad);
    return { pad, prim: padPrimitive(comp, pad), pos };
  });
}

/** Шелкография в мировых координатах */
export function silkLineWorld(comp: PlacedComponent, s: SilkLine): { a: Pt; b: Pt; width: Nm } {
  const [x1, y1] = rotate90(s.x1, s.y1, comp.rotation);
  const [x2, y2] = rotate90(s.x2, s.y2, comp.rotation);
  return {
    a: { x: comp.x + x1, y: comp.y + y1 },
    b: { x: comp.x + x2, y: comp.y + y2 },
    width: s.width,
  };
}

export function silkCircleWorld(comp: PlacedComponent, s: SilkCircle): { c: Pt; r: Nm; width: Nm } {
  const [cx, cy] = rotate90(s.cx, s.cy, comp.rotation);
  return { c: { x: comp.x + cx, y: comp.y + cy }, r: s.r, width: s.width };
}

/** Courtyard компонента в мировых координатах */
export function courtyardWorld(comp: PlacedComponent): RotatedRect {
  const fp = getFootprint(comp.footprintId);
  const rot = ((comp.rotation % 360) + 360) % 360;
  const swapped = rot === 90 || rot === 270;
  return {
    cx: comp.x,
    cy: comp.y,
    w: swapped ? fp.courtyard.h : fp.courtyard.w,
    h: swapped ? fp.courtyard.w : fp.courtyard.h,
    rot: 0, // уже учтён свапом w/h — остаётся axis-aligned
  };
}

/** Ссылка на вывод: "componentId/padName" */
export const padRef = (componentId: string, padName: string): string => `${componentId}/${padName}`;

export function parsePadRef(ref: string): { componentId: string; padName: string } | null {
  const idx = ref.lastIndexOf('/');
  if (idx <= 0) return null;
  return { componentId: ref.slice(0, idx), padName: ref.slice(idx + 1) };
}

/** Найти компонент и вывод по ссылке */
export function resolvePadRef<T extends { components: PlacedComponent[] }>(
  project: T,
  ref: string,
): { comp: PlacedComponent; pad: Pad; pos: Pt } | null {
  const parsed = parsePadRef(ref);
  if (!parsed) return null;
  const comp = project.components.find((c) => c.id === parsed.componentId);
  if (!comp) return null;
  const fp = getFootprint(comp.footprintId);
  const pad = fp.pads.find((p) => p.name === parsed.padName);
  if (!pad) return null;
  return { comp, pad, pos: padAbsPosition(comp, pad) };
}
