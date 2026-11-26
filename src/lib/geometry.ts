import type { Nm, Pt } from '../types';

/** ============================================================
 *  2D-геометрия для PCB «Trace».
 *  Все единицы — нанометры (целые числа), расстояния могут быть
 *  отрицательными (пересечение объектов) — это удобно для DRC.
 *  ============================================================ */

/** Точное целочисленное вращение вектора на кратные 90° углы */
export function rotate90(x: Nm, y: Nm, deg: number): [Nm, Nm] {
  const norm = (v: Nm): Nm => (v === 0 ? 0 : v); // -0 → +0
  const d = (((deg % 360) + 360) % 360 + 360) % 360;
  switch (d) {
    case 0: return [norm(x), norm(y)];
    case 90: return [norm(-y), norm(x)];
    case 180: return [norm(-x), norm(-y)];
    case 270: return [norm(y), norm(-x)];
    default: {
      // Произвольный угол (на будущее), через cos/sin
      const r = (d * Math.PI) / 180;
      const c = Math.cos(r);
      const s = Math.sin(r);
      return [norm(Math.round(x * c - y * s)), norm(Math.round(x * s + y * c))];
    }
  }
}

export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

export function pointToSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = a.x + t * abx;
  const cy = a.y + t * aby;
  return Math.hypot(p.x - cx, p.y - cy);
}

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

const onSegment = (a: Pt, b: Pt, p: Pt): boolean =>
  Math.min(a.x, b.x) - 1e-9 <= p.x && p.x <= Math.max(a.x, b.x) + 1e-9 &&
  Math.min(a.y, b.y) - 1e-9 <= p.y && p.y <= Math.max(a.y, b.y) + 1e-9;

/** Пересекаются ли два отрезка (включая касание и коллинеарное перекрытие) */
export function segmentsIntersect(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d1 = cross(p3, p4, p1);
  const d2 = cross(p3, p4, p2);
  const d3 = cross(p1, p2, p3);
  const d4 = cross(p1, p2, p4);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  if (Math.abs(d1) < 1e-9 && onSegment(p3, p4, p1)) return true;
  if (Math.abs(d2) < 1e-9 && onSegment(p3, p4, p2)) return true;
  if (Math.abs(d3) < 1e-9 && onSegment(p1, p2, p3)) return true;
  if (Math.abs(d4) < 1e-9 && onSegment(p1, p2, p4)) return true;
  return false;
}

/** Расстояние между двумя отрезками (0 при пересечении) */
export function segmentSegmentDistance(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(
    pointToSegmentDistance(a, c, d),
    pointToSegmentDistance(b, c, d),
    pointToSegmentDistance(c, a, b),
    pointToSegmentDistance(d, a, b),
  );
}

/** Расстояние от точки до капсулы (отрезок + радиус) */
export function pointCapsuleDistance(p: Pt, a: Pt, b: Pt, r: number): number {
  return pointToSegmentDistance(p, a, b) - r;
}

export interface RotatedRect {
  cx: Nm;
  cy: Nm;
  w: Nm;
  h: Nm;
  /** Угол в радианах (CCW против часовой в системе с Y вверх; для геометрии знака не важен) */
  rot: number;
}

function toLocal(p: Pt, r: RotatedRect): Pt {
  const dx = p.x - r.cx;
  const dy = p.y - r.cy;
  const cos = Math.cos(r.rot);
  const sin = Math.sin(r.rot);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

export function pointInRotatedRect(p: Pt, r: RotatedRect, pad = 0): boolean {
  const l = toLocal(p, r);
  return Math.abs(l.x) <= r.w / 2 + pad && Math.abs(l.y) <= r.h / 2 + pad;
}

/** Расстояние от точки до повёрнутого прямоугольника (0 внутри) */
export function pointRotatedRectDistance(p: Pt, r: RotatedRect): number {
  const l = toLocal(p, r);
  const dx = Math.abs(l.x) - r.w / 2;
  const dy = Math.abs(l.y) - r.h / 2;
  if (dx <= 0 && dy <= 0) return 0;
  const ex = Math.max(dx, 0);
  const ey = Math.max(dy, 0);
  return Math.hypot(ex, ey);
}

function localRectCorners(r: RotatedRect): Pt[] {
  const hx = r.w / 2;
  const hy = r.h / 2;
  // локальные (не повёрнутые) вершины — используем только при работе в локальной системе
  return [
    { x: -hx, y: -hy },
    { x: hx, y: -hy },
    { x: hx, y: hy },
    { x: -hx, y: hy },
  ];
}

function rectEdgesLocal(r: RotatedRect): [Pt, Pt][] {
  const c = localRectCorners(r);
  return [
    [c[0], c[1]],
    [c[1], c[2]],
    [c[2], c[3]],
    [c[3], c[0]],
  ];
}

/** Расстояние от отрезка до повёрнутого прямоугольника (0 при пересечении) */
export function segmentRotatedRectDistance(a: Pt, b: Pt, r: RotatedRect): number {
  const la = toLocal(a, r);
  const lb = toLocal(b, r);
  const local: RotatedRect = { cx: 0, cy: 0, w: r.w, h: r.h, rot: 0 };
  if (pointInRotatedRect(la, local) || pointInRotatedRect(lb, local)) return 0;
  let best = Infinity;
  for (const [e1, e2] of rectEdgesLocal(local)) {
    best = Math.min(best, segmentSegmentDistance(la, lb, e1, e2));
  }
  return best;
}

function rectAxesWorld(r: RotatedRect): Pt[] {
  const cos = Math.cos(r.rot);
  const sin = Math.sin(r.rot);
  // мира = поворот локальных осей (1,0) и (0,1)
  const axisX = { x: cos, y: sin };
  const axisY = { x: -sin, y: cos };
  return [axisX, axisY];
}

function rectCornersWorld(r: RotatedRect): Pt[] {
  const cos = Math.cos(r.rot);
  const sin = Math.sin(r.rot);
  const hx = r.w / 2;
  const hy = r.h / 2;
  const local = [
    { x: -hx, y: -hy },
    { x: hx, y: -hy },
    { x: hx, y: hy },
    { x: -hx, y: hy },
  ];
  return local.map((l) => ({
    x: r.cx + l.x * cos - l.y * sin,
    y: r.cy + l.x * sin + l.y * cos,
  }));
}

/** Пересечение повёрнутых прямоугольников (SAT) */
export function rotatedRectsOverlap(a: RotatedRect, b: RotatedRect): boolean {
  const axes = [...rectAxesWorld(a), ...rectAxesWorld(b)];
  const ca = rectCornersWorld(a);
  const cb = rectCornersWorld(b);
  for (const axis of axes) {
    const norm = Math.hypot(axis.x, axis.y) || 1;
    const ax = axis.x / norm;
    const ay = axis.y / norm;
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const p of ca) {
      const v = p.x * ax + p.y * ay;
      if (v < minA) minA = v;
      if (v > maxA) maxA = v;
    }
    for (const p of cb) {
      const v = p.x * ax + p.y * ay;
      if (v < minB) minB = v;
      if (v > maxB) maxB = v;
    }
    if (maxA < minB || maxB < minA) return false;
  }
  return true;
}

/** Расстояние между повёрнутыми прямоугольниками (0 при пересечении) */
export function rotatedRectRectDistance(a: RotatedRect, b: RotatedRect): number {
  if (rotatedRectsOverlap(a, b)) return 0;
  const ea = edgesWorld(a);
  const eb = edgesWorld(b);
  let best = Infinity;
  for (const [a1, a2] of ea) {
    for (const [b1, b2] of eb) {
      best = Math.min(best, segmentSegmentDistance(a1, a2, b1, b2));
    }
  }
  return best;
}

function edgesWorld(r: RotatedRect): [Pt, Pt][] {
  const c = rectCornersWorld(r);
  return [
    [c[0], c[1]],
    [c[1], c[2]],
    [c[2], c[3]],
    [c[3], c[0]],
  ];
}

/** ===== Примитивы для DRC ===== */
export type Primitive =
  | { kind: 'circle'; x: Nm; y: Nm; r: Nm }
  | { kind: 'rect'; rect: RotatedRect }
  | { kind: 'capsule'; a: Pt; b: Pt; r: Nm };

export function primitiveDistance(p: Primitive, q: Primitive): number {
  // circle × circle
  if (p.kind === 'circle' && q.kind === 'circle') {
    return Math.hypot(p.x - q.x, p.y - q.y) - p.r - q.r;
  }
  // circle × rect
  if (p.kind === 'circle' && q.kind === 'rect') {
    return pointRotatedRectDistance({ x: p.x, y: p.y }, q.rect) - p.r;
  }
  if (p.kind === 'rect' && q.kind === 'circle') {
    return pointRotatedRectDistance({ x: q.x, y: q.y }, p.rect) - q.r;
  }
  // circle × capsule
  if (p.kind === 'circle' && q.kind === 'capsule') {
    return pointToSegmentDistance({ x: p.x, y: p.y }, q.a, q.b) - q.r - p.r;
  }
  if (p.kind === 'capsule' && q.kind === 'circle') {
    return pointToSegmentDistance({ x: q.x, y: q.y }, p.a, p.b) - p.r - q.r;
  }
  // rect × rect
  if (p.kind === 'rect' && q.kind === 'rect') {
    return rotatedRectRectDistance(p.rect, q.rect);
  }
  // rect × capsule
  if (p.kind === 'rect' && q.kind === 'capsule') {
    return segmentRotatedRectDistance(q.a, q.b, p.rect) - q.r;
  }
  if (p.kind === 'capsule' && q.kind === 'rect') {
    return segmentRotatedRectDistance(p.a, p.b, q.rect) - p.r;
  }
  // capsule × capsule
  if (p.kind === 'capsule' && q.kind === 'capsule') {
    return segmentSegmentDistance(p.a, p.b, q.a, q.b) - p.r - q.r;
  }
  return Infinity;
}

/** Точка внутри примитива (для DRC/hit-test) с запасом pad */
export function primitiveContainsPoint(p: Primitive, pt: Pt, pad = 0): boolean {
  switch (p.kind) {
    case 'circle':
      return Math.hypot(pt.x - p.x, pt.y - p.y) <= p.r + pad;
    case 'rect':
      return pointInRotatedRect(pt, p.rect, pad);
    case 'capsule':
      return pointToSegmentDistance(pt, p.a, p.b) <= p.r + pad;
  }
}

/** Ближайшая точка примитива к произвольной — для позиционирования меток DRC */
export function primitiveClosestPoint(p: Primitive, to: Pt): Pt {
  switch (p.kind) {
    case 'circle': {
      const d = Math.hypot(to.x - p.x, to.y - p.y) || 1;
      return { x: p.x + ((to.x - p.x) / d) * p.r, y: p.y + ((to.y - p.y) / d) * p.r };
    }
    case 'rect': {
      // приближение: центр + направление
      return { x: p.rect.cx, y: p.rect.cy };
    }
    case 'capsule': {
      const abx = p.b.x - p.a.x, aby = p.b.y - p.a.y;
      const lenSq = abx * abx + aby * aby;
      let t = lenSq === 0 ? 0 : ((to.x - p.a.x) * abx + (to.y - p.a.y) * aby) / lenSq;
      t = Math.max(0, Math.min(1, t));
      return { x: p.a.x + t * abx, y: p.a.y + t * aby };
    }
  }
}

/** MST (алгоритм Прима) для rat's nest: возвращает пары индексов точек */
export function mstPairs(points: Pt[]): [number, number][] {
  const n = points.length;
  if (n < 2) return [];
  const inTree = new Array<boolean>(n).fill(false);
  const minDist = new Array<number>(n).fill(Infinity);
  const parent = new Array<number>(n).fill(-1);
  minDist[0] = 0;
  const edges: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    let u = -1;
    let best = Infinity;
    for (let j = 0; j < n; j++) {
      if (!inTree[j] && minDist[j] < best) {
        best = minDist[j];
        u = j;
      }
    }
    if (u === -1) break;
    inTree[u] = true;
    if (parent[u] !== -1) edges.push([parent[u], u]);
    for (let v = 0; v < n; v++) {
      if (!inTree[v]) {
        const d = dist(points[u], points[v]);
        if (d < minDist[v]) {
          minDist[v] = d;
          parent[v] = u;
        }
      }
    }
  }
  return edges;
}
