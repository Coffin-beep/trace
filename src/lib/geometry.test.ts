import { describe, it, expect } from 'vitest';
import {
  rotate90, pointToSegmentDistance, segmentSegmentDistance, segmentsIntersect,
  rotatedRectsOverlap, rotatedRectRectDistance, primitiveDistance, mstPairs,
} from './geometry';
import type { Pt } from '../types';
import { mm } from './units';

const P = (x: number, y: number): Pt => ({ x: mm(x), y: mm(y) });

describe('rotate90', () => {
  it('поворачивает векторы на кратные 90°', () => {
    expect(rotate90(100, 0, 90)).toEqual([0, 100]);
    expect(rotate90(100, 0, 180)).toEqual([-100, 0]);
    expect(rotate90(100, 0, 270)).toEqual([0, -100]);
    expect(rotate90(30, 40, 0)).toEqual([30, 40]);
    // 360° == 0°
    expect(rotate90(30, 40, 360)).toEqual([30, 40]);
    // отрицательный угол нормализуется
    expect(rotate90(100, 0, -90)).toEqual([0, -100]);
  });

  it('целочисленные координаты не накапливают ошибку float', () => {
    // cos(90°) в float ≈ 6e-17, наивное умножение дало бы 9.999999e-15 вместо 0
    expect(rotate90(1_000_000, 0, 90)[0]).toBe(0);
    expect(rotate90(0, 1_000_000, 90)[1]).toBe(0);
  });
});

describe('pointToSegmentDistance', () => {
  it('считает расстояние до сегмента и до его концов', () => {
    expect(pointToSegmentDistance(P(0, 5), P(-5, 0), P(5, 0))).toBeCloseTo(mm(5), 0);
    expect(pointToSegmentDistance(P(10, 0), P(-5, 0), P(5, 0))).toBeCloseTo(mm(5), 0);
    expect(pointToSegmentDistance(P(2, 0), P(-5, 0), P(5, 0))).toBe(0);
  });

  it('вырожденный сегмент (точка)', () => {
    expect(pointToSegmentDistance(P(3, 4), P(0, 0), P(0, 0))).toBeCloseTo(mm(5), 0);
  });
});

describe('segmentsIntersect', () => {
  it('находит пересечение и касание', () => {
    expect(segmentsIntersect(P(0, 0), P(10, 10), P(0, 10), P(10, 0))).toBe(true);
    expect(segmentsIntersect(P(0, 0), P(10, 0), P(5, 0), P(5, 5))).toBe(true); // касание в коллинеарной точке
    expect(segmentsIntersect(P(0, 0), P(10, 0), P(0, 1), P(10, 1))).toBe(false);
    expect(segmentsIntersect(P(0, 0), P(4, 0), P(2, 0), P(6, 0))).toBe(true); // коллинеарное перекрытие
  });
});

describe('segmentSegmentDistance', () => {
  it('0 для пересекающихся, положительное иначе', () => {
    expect(segmentSegmentDistance(P(0, 0), P(10, 0), P(5, -1), P(5, 1))).toBe(0);
    expect(segmentSegmentDistance(P(0, 0), P(10, 0), P(0, 3), P(10, 3))).toBeCloseTo(mm(3), 0);
    // диагональ к углу
    expect(segmentSegmentDistance(P(0, 0), P(1, 0), P(4, 4), P(4, 5))).toBeCloseTo(mm(5), 0);
  });
});

describe('rotatedRectsOverlap / rotatedRectRectDistance', () => {
  const rect = (cx: number, cy: number, w: number, h: number, rotDeg = 0) => ({
    cx: mm(cx), cy: mm(cy), w: mm(w), h: mm(h), rot: (rotDeg * Math.PI) / 180,
  });

  it('пересекающиеся и непересекающиеся прямоугольники', () => {
    expect(rotatedRectsOverlap(rect(0, 0, 4, 2), rect(3.9, 0, 4, 2))).toBe(true);
    expect(rotatedRectsOverlap(rect(0, 0, 4, 2), rect(4.1, 0, 4, 2))).toBe(false);
    expect(rotatedRectsOverlap(rect(0, 0, 4, 2), rect(0, 2.1, 4, 2))).toBe(false);
    // поворот 90°: эквивалент свапа w/h
    expect(rotatedRectsOverlap(rect(0, 0, 4, 2, 90), rect(0, 2.9, 4, 2, 90))).toBe(true);
  });

  it('расстояние между прямоугольниками', () => {
    expect(rotatedRectRectDistance(rect(0, 0, 2, 2), rect(5, 0, 2, 2))).toBeCloseTo(mm(3), 0);
    expect(rotatedRectRectDistance(rect(0, 0, 2, 2), rect(1, 0, 2, 2))).toBe(0);
  });
});

describe('primitiveDistance', () => {
  it('капсулы (дорожки): вычитает радиусы', () => {
    const d = primitiveDistance(
      { kind: 'capsule', a: P(0, 0), b: P(10, 0), r: mm(0.127) },
      { kind: 'capsule', a: P(0, 0.4), b: P(10, 0.4), r: mm(0.127) },
    );
    expect(d).toBeCloseTo(mm(0.4 - 0.254), 0);
  });

  it('круг × круг (переходные)', () => {
    const d = primitiveDistance(
      { kind: 'circle', x: 0, y: 0, r: mm(0.5) },
      { kind: 'circle', x: mm(1.5), y: 0, r: mm(0.5) },
    );
    expect(d).toBeCloseTo(mm(0.5), 0);
  });

  it('капсула × повёрнутый прямоугольник (дорожка vs SMD-площадка)', () => {
    const d = primitiveDistance(
      { kind: 'capsule', a: P(-3, 1.5), b: P(3, 1.5), r: mm(0.05) },
      { kind: 'rect', rect: { cx: 0, cy: 0, w: mm(1), h: mm(1), rot: 0 } },
    );
    // расстояние от отрезка (y=1.5) до прямоугольника (верхняя грань y=0.5) = 1.0 mm, минус радиус
    expect(d).toBeCloseTo(mm(0.95), 0);
  });

  it('отрицательное значение при пересечении', () => {
    const d = primitiveDistance(
      { kind: 'circle', x: 0, y: 0, r: mm(1) },
      { kind: 'circle', x: mm(1), y: 0, r: mm(1) },
    );
    expect(d).toBeLessThan(0);
  });
});

describe('mstPairs', () => {
  it('связывает N точек N-1 ребром', () => {
    const pts = [P(0, 0), P(10, 0), P(5, 5), P(5, 12)];
    const edges = mstPairs(pts);
    expect(edges).toHaveLength(3);
    // все вершины охвачены деревом
    const covered = new Set(edges.flat());
    expect(covered.size).toBe(4);
  });

  it('меньше 2 точек — пусто', () => {
    expect(mstPairs([P(0, 0)])).toEqual([]);
    expect(mstPairs([])).toEqual([]);
  });
});
