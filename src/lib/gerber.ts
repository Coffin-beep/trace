import type { CopperLayer, Nm, ProjectSnapshot } from '../types';
import { getFootprint } from './library';
import { padEffectiveSize, silkCircleWorld, silkLineWorld } from './footprintGeom';
import { rotate90 } from './geometry';
import type { Pt } from '../types';

/**
 * Генерация Gerber RS-274X (с X2-атрибутами) и файла сверления Excellon.
 *
 * Формат координат: %FSLAX46Y46% + %MOMM% — 4.6, десятичный mm.
 * 1 LSB формата = 1e-6 mm = 1 нанометр (внутренней единицы Trace),
 * поэтому координаты выводятся как целые числа нанометров напрямую —
 * без потери точности и без ошибок округления.
 *
 * Ось Y инвертируется (в Gerber +Y направлена вверх, на холсте — вниз).
 */

export interface GerberFile {
  name: string;
  content: string;
}

/** 1 LSB = 1e-6 mm = 1 nm → просто целое число */
const fs = (nm: Nm): string => String(Math.round(nm));
/** Координата пары со знаком минуса для Y (зеркалирование) */
const fsY = (nm: Nm): string => String(Math.round(-nm));
/** Значение апертуры в mm с 6 знаками */
const ap = (nm: Nm): string => (nm / 1e6).toFixed(6);

class ApertureTable {
  private map = new Map<string, number>();
  readonly defs: string[] = [];

  add(key: string, def: string): number {
    const existing = this.map.get(key);
    if (existing !== undefined) return existing;
    const code = 10 + this.map.size;
    this.map.set(key, code);
    this.defs.push(`%ADD${code}${def}*%`);
    return code;
  }
}

class GerberWriter {
  private table = new ApertureTable();
  private flashes: { aperture: number; at: Pt }[] = [];
  private draws: { aperture: number; pts: Pt[] }[] = [];

  addFlash(apertureKey: string, def: string, at: Pt) {
    const code = this.table.add(apertureKey, def);
    this.flashes.push({ aperture: code, at });
  }

  addDraw(apertureKey: string, def: string, pts: Pt[]) {
    if (pts.length < 2) return;
    const code = this.table.add(apertureKey, def);
    this.draws.push({ aperture: code, pts });
  }

  render(meta: { layerName: string; fileFunction: string }): string {
    const L: string[] = [];
    L.push('G04 Trace PCB Editor — RS-274X / X2 export*');
    L.push(`G04 Layer: ${meta.layerName}*`);
    L.push('%TF.GenerationSoftware,ArenaTrace,TracePCBEditor,1.0.0*%');
    L.push(`%TF.FileFunction,${meta.fileFunction}*%`);
    L.push('%TF.Part,Single*%');
    L.push('%FSLAX46Y46*%');
    L.push('%MOMM*%');
    L.push('%LPD*%');
    L.push(...this.table.defs);
    L.push('G01*');
    L.push('G04 Draws*');
    let currentAperture = -1;
    for (const d of this.draws) {
      if (d.aperture !== currentAperture) {
        L.push(`D${d.aperture}*`);
        currentAperture = d.aperture;
      }
      const [first, ...rest] = d.pts;
      L.push(`X${fs(first.x)}Y${fsY(first.y)}D02*`);
      for (const p of rest) {
        L.push(`X${fs(p.x)}Y${fsY(p.y)}D01*`);
      }
    }
    L.push('G04 Flashes*');
    currentAperture = -1;
    for (const f of this.flashes) {
      if (f.aperture !== currentAperture) {
        L.push(`D${f.aperture}*`);
        currentAperture = f.aperture;
      }
      L.push(`X${fs(f.at.x)}Y${fsY(f.at.y)}D03*`);
    }
    L.push('M02*');
    return L.join('\n') + '\n';
  }
}

/** Полигон-окружность (для шелкографии) */
function circlePolygon(cx: Nm, cy: Nm, r: Nm, segments = 36): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push({ x: Math.round(cx + Math.cos(a) * r), y: Math.round(cy + Math.sin(a) * r) });
  }
  return pts;
}

const cuApertures = {
  /** Апертура дорожки (круглая) */
  track: (w: Nm) => ({ key: `C:${w}`, def: `C,${ap(w)}` }),
  /** Прямоугольная (в т.ч. roundrect→R с комментарием) */
  rect: (w: Nm, h: Nm) => ({ key: `R:${w}x${h}`, def: `R,${ap(w)}X${ap(h)}` }),
  circle: (d: Nm) => ({ key: `C:${d}`, def: `C,${ap(d)}` }),
};

function buildCopperLayer(project: ProjectSnapshot, layer: CopperLayer): string {
  const w = new GerberWriter();

  // Дорожки
  for (const t of project.tracks) {
    if (t.layer !== layer) continue;
    const a = cuApertures.track(t.width);
    w.addDraw(a.key, a.def, t.points.map((p) => ({ ...p })));
  }

  // Переходные отверстия — обе медные стороны
  for (const via of project.vias) {
    const a = cuApertures.circle(via.diameter);
    w.addFlash(a.key, a.def, { x: via.x, y: via.y });
  }

  // Площадки
  for (const comp of project.components) {
    const fp = getFootprint(comp.footprintId);
    for (const pad of fp.pads) {
      const through = pad.layer === 'through';
      const padLayer = through ? null : comp.layer;
      if (!through && padLayer !== layer) continue;

      const [dx, dy] = rotate90(pad.x, pad.y, comp.rotation);
      const at = { x: comp.x + dx, y: comp.y + dy };
      if (pad.shape === 'circle') {
        const a = cuApertures.circle(pad.w);
        w.addFlash(a.key, a.def, at);
      } else {
        // rect / roundrect — по 90° поворотам достаточно свапа осей
        const { w: ew, h: eh } = padEffectiveSize(pad, comp.rotation);
        const a = cuApertures.rect(ew, eh);
        w.addFlash(a.key, a.def, at);
      }
    }
  }

  const isTop = layer === 'F.Cu';
  return w.render({
    layerName: isTop ? 'F_Cu (top)' : 'B_Cu (bottom)',
    fileFunction: isTop ? 'Copper,L1,Top' : 'Copper,L2,Bot',
  });
}

function buildSilkscreen(project: ProjectSnapshot): string {
  const w = new GerberWriter();
  for (const comp of project.components) {
    const fp = getFootprint(comp.footprintId);
    for (const s of fp.silk) {
      const lw = silkLineWorld(comp, s);
      const key = `SILK:${lw.width}`;
      w.addDraw(key, `C,${ap(lw.width)}`, [lw.a, lw.b]);
    }
    for (const s of fp.silkCircles) {
      const sc = silkCircleWorld(comp, s);
      const key = `SILK:${sc.width}`;
      w.addDraw(key, `C,${ap(sc.width)}`, circlePolygon(sc.c.x, sc.c.y, sc.r));
    }
  }
  return w.render({ layerName: 'F_Silkscreen (top)', fileFunction: 'Legend,Top' });
}

function buildEdgeCuts(project: ProjectSnapshot): string {
  const w = new GerberWriter();
  const hw = project.boardWidth / 2;
  const hh = project.boardHeight / 2;
  const width = 100_000; // 0.1 mm
  const rect: Pt[] = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
    { x: -hw, y: -hh },
  ];
  w.addDraw(`EDGE:${width}`, `C,${ap(width)}`, rect);
  return w.render({ layerName: 'Edge_Cuts (board outline)', fileFunction: 'Profile,NP' });
}

/** Группировка отверстий сверления по диаметру */
function buildDrill(project: ProjectSnapshot): string {
  const drills = new Map<number, Pt[]>(); // drill(nm) -> positions
  const addDrill = (drill: Nm, at: Pt) => {
    const arr = drills.get(drill) ?? [];
    arr.push(at);
    drills.set(drill, arr);
  };

  for (const via of project.vias) addDrill(via.drill, { x: via.x, y: via.y });
  for (const comp of project.components) {
    const fp = getFootprint(comp.footprintId);
    for (const pad of fp.pads) {
      if (pad.drill === undefined) continue;
      const [dx, dy] = rotate90(pad.x, pad.y, comp.rotation);
      addDrill(pad.drill, { x: comp.x + dx, y: comp.y + dy });
    }
  }

  const sizes = [...drills.keys()].sort((a, b) => a - b);
  const L: string[] = [];
  L.push('M48');
  L.push('; DRILL file — Trace PCB Editor (Excellon)');
  L.push('; FORMAT={-:-/ absolute / metric / decimal}');
  L.push('; #@! TF.GenerationSoftware,ArenaTrace,TracePCBEditor,1.0.0');
  L.push('; All holes are through-hole (PTH)');
  L.push('METRIC');
  sizes.forEach((d, i) => L.push(`T${i + 1}C${(d / 1e6).toFixed(3)}`));
  L.push('%');
  L.push('G90');
  sizes.forEach((d, i) => {
    L.push(`T${i + 1}`);
    for (const p of drills.get(d)!) {
      L.push(`X${(p.x / 1e6).toFixed(4)}Y${(-p.y / 1e6).toFixed(4)}`);
    }
  });
  L.push('M30');
  return L.join('\n') + '\n';
}

export function safeName(name: string): string {
  const s = name.trim().toLowerCase().replace(/[^a-z0-9а-яё_-]+/gi, '-').replace(/^-+|-+$/g, '');
  return s.length > 0 ? s : 'board';
}

export interface GerberBundle {
  files: GerberFile[];
}

export function generateGerbers(project: ProjectSnapshot): GerberBundle {
  const base = safeName(project.boardName);
  return {
    files: [
      { name: `${base}-F_Cu.gbr`, content: buildCopperLayer(project, 'F.Cu') },
      { name: `${base}-B_Cu.gbr`, content: buildCopperLayer(project, 'B.Cu') },
      { name: `${base}-F_Silkscreen.gbr`, content: buildSilkscreen(project) },
      { name: `${base}-Edge_Cuts.gbr`, content: buildEdgeCuts(project) },
      { name: `${base}-PTH.drl`, content: buildDrill(project) },
    ],
  };
}
