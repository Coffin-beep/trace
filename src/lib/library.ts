import raw from './library.json';
import type { FootprintDef, Pad } from '../types';
import { mm } from './units';

/**
 * Загрузка библиотеки компонентов из JSON (src/lib/library.json, единицы — мм)
 * с конвертацией во внутреннюю систему нанометров.
 */

interface RawPad {
  name: string; x: number; y: number; w: number; h: number;
  shape: 'rect' | 'circle' | 'roundrect';
  layer?: 'F.Cu' | 'B.Cu' | 'through';
  drill?: number;
}
interface RawFootprint {
  id: string; name: string; category: string; prefix: string; value: string;
  description: string;
  pads: RawPad[];
  silk: { x1: number; y1: number; x2: number; y2: number; w: number }[];
  silkCircles: { cx: number; cy: number; r: number; w: number }[];
  courtyard: { w: number; h: number };
}
interface RawLibrary {
  version: number;
  units: string;
  footprints: RawFootprint[];
}

function convert(fp: RawFootprint): FootprintDef {
  return {
    id: fp.id,
    name: fp.name,
    category: fp.category,
    prefix: fp.prefix,
    value: fp.value,
    description: fp.description,
    pads: fp.pads.map(
      (p): Pad => ({
        name: p.name,
        x: mm(p.x),
        y: mm(p.y),
        w: mm(p.w),
        h: mm(p.h),
        shape: p.shape,
        // SMD-площадки наследуют слой компонента; THT — through (обе стороны + сверловка)
        layer: p.layer ?? 'F.Cu',
        drill: p.drill !== undefined ? mm(p.drill) : undefined,
      }),
    ),
    silk: (fp.silk ?? []).map((s) => ({
      x1: mm(s.x1), y1: mm(s.y1), x2: mm(s.x2), y2: mm(s.y2), width: mm(s.w),
    })),
    silkCircles: (fp.silkCircles ?? []).map((s) => ({
      cx: mm(s.cx), cy: mm(s.cy), r: mm(s.r), width: mm(s.w),
    })),
    courtyard: { w: mm(fp.courtyard.w), h: mm(fp.courtyard.h) },
  };
}

const data = raw as unknown as RawLibrary;

export const LIBRARY: FootprintDef[] = data.footprints.map(convert);

const byId = new Map(LIBRARY.map((f) => [f.id, f]));

export function getFootprint(id: string): FootprintDef {
  const fp = byId.get(id);
  if (!fp) throw new Error(`Footprint not found: ${id}`);
  return fp;
}

export const LIBRARY_CATEGORIES: string[] = [...new Set(LIBRARY.map((f) => f.category))];
