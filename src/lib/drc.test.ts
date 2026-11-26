import { describe, it, expect } from 'vitest';
import { runDrc } from './drc';
import { buildDemoBoard, blankProject } from './demoBoard';
import { getFootprint } from './library';
import { padAbsPosition } from './footprintGeom';
import { mm, mil, uid } from './units';
import type { PlacedComponent, ProjectSnapshot, Net } from '../types';

/** Минимальная «чистая» плата: два компонента, одно соединение одной цепью */
function cleanProject(): ProjectSnapshot {
  const r: PlacedComponent = { id: uid('cmp'), footprintId: 'R0805', reference: 'R1', value: '10k', x: mm(0), y: mm(0), rotation: 0, layer: 'F.Cu' };
  const c: PlacedComponent = { id: uid('cmp'), footprintId: 'C0805', reference: 'C1', value: '100nF', x: mm(30), y: mm(0), rotation: 0, layer: 'F.Cu' };
  const rPad = padAbsPosition(r, getFootprint('R0805').pads[1]);   // R1.2
  const cPad = padAbsPosition(c, getFootprint('C0805').pads[0]);   // C1.1
  const net: Net = { id: 'net_1', name: 'Net-1', members: [`${r.id}/2`, `${c.id}/1`] };
  return {
    boardName: 'clean', boardWidth: mm(80), boardHeight: mm(60),
    components: [r, c],
    tracks: [{ id: uid('trk'), netId: 'net_1', layer: 'F.Cu', width: mil(20), points: [rPad, cPad] }],
    vias: [], nets: [net], refCounters: { R: 2, C: 2 }, netCounter: 1,
  };
}

describe('DRC — чистая плата', () => {
  it('не выдаёт ошибок и предупреждений', () => {
    const violations = runDrc(cleanProject());
    expect(violations).toEqual([]);
  });
});

describe('DRC — демо-плата с намеренными ошибками', () => {
  const violations = runDrc(buildDemoBoard());
  const byType = (t: string) => violations.filter((v) => v.type === t);

  it('обнаруживает зазор < 6 mil между дорожками разных цепей', () => {
    expect(byType('clearance').length).toBeGreaterThanOrEqual(1);
  });

  it('обнаруживает неразведённую (разорванную) цепь GND', () => {
    const unrouted = byType('unrouted');
    expect(unrouted.length).toBeGreaterThanOrEqual(1);
    expect(unrouted[0].message).toContain('GND');
  });

  it('обнаруживает пересечение courtyard R1 × C1', () => {
    expect(byType('courtyard').length).toBeGreaterThanOrEqual(1);
  });

  it('обнаруживает висячий конец дорожки', () => {
    expect(byType('dangling').length).toBeGreaterThanOrEqual(1);
  });

  it('не ругается на минимальную ширину дорожки (все ≥ 10 mil)', () => {
    expect(byType('min-width')).toHaveLength(0);
  });
});

/** Безкомпонентный проект: две параллельные дорожки на большом поле */
function twoTracks(offsetMil: number, sameNet: boolean): ProjectSnapshot {
  const mk = (yMil: number, netId: string | null) => ({
    id: uid('trk'), netId, layer: 'F.Cu' as const, width: mil(10),
    points: [{ x: mm(-20), y: mil(yMil) }, { x: mm(20), y: mil(yMil) }],
  });
  return {
    ...blankProject(),
    boardWidth: mm(80), boardHeight: mm(60),
    components: [],
    tracks: [mk(0, 'net_1'), mk(offsetMil, sameNet ? 'net_1' : 'net_2')],
    vias: [],
    nets: [
      { id: 'net_1', name: 'NET-1', members: [] },
      { id: 'net_2', name: 'NET-2', members: [] },
    ],
  };
}

describe('DRC — зазор', () => {
  it('дорожки одной цепи вплотную друг к другу не считаются нарушением', () => {
    expect(runDrc(twoTracks(5, true)).filter((v) => v.type === 'clearance')).toHaveLength(0);
  });

  it('дорожки разных цепей вплотную — нарушение зазора', () => {
    expect(runDrc(twoTracks(5, false)).filter((v) => v.type === 'clearance').length).toBeGreaterThanOrEqual(1);
  });

  it('шина 3 mm между дорожками разных цепей — не нарушение', () => {
    const proj = twoTracks(0, false);
    proj.tracks[1].points = [{ x: mm(-20), y: mm(3) }, { x: mm(20), y: mm(3) }];
    expect(runDrc(proj).filter((v) => v.type === 'clearance')).toHaveLength(0);
  });
});

describe('DRC — связность цепи', () => {
  it('цепь из двух дорожек со стыком посередине считается соединённой', () => {
    const base = cleanProject();
    const t = base.tracks[0];
    const mid = { x: mm(15), y: mm(0) };
    base.tracks = [
      { ...t, id: uid('trk'), points: [t.points[0], mid] },
      { ...t, id: uid('trk'), points: [mid, t.points[1]] },
    ];
    expect(runDrc(base).filter((v) => v.type === 'unrouted')).toHaveLength(0);
  });

  it('цепь без дорожек — все выводы не соединены', () => {
    const r: PlacedComponent = { id: uid('cmp'), footprintId: 'R0805', reference: 'R1', value: '1k', x: 0, y: 0, rotation: 0, layer: 'F.Cu' };
    const c: PlacedComponent = { id: uid('cmp'), footprintId: 'C0805', reference: 'C1', value: '1nF', x: mm(20), y: 0, rotation: 0, layer: 'F.Cu' };
    const proj: ProjectSnapshot = {
      ...blankProject(),
      boardWidth: mm(80), boardHeight: mm(60),
      components: [r, c],
      tracks: [], vias: [],
      nets: [{ id: 'n1', name: 'NET', members: [`${r.id}/1`, `${c.id}/1`] }],
    };
    const v = runDrc(proj);
    expect(v.filter((x) => x.type === 'unrouted')).toHaveLength(1);
  });

  it('цепь, замкнутая через via на другой слой, соединена', () => {
    // THT-компоненты: их площадки обеих сторон соединяются с дорогой любого слоя
    const a: PlacedComponent = { id: uid('cmp'), footprintId: 'R_THT', reference: 'R1', value: '1k', x: 0, y: 0, rotation: 0, layer: 'F.Cu' };
    const b: PlacedComponent = { id: uid('cmp'), footprintId: 'R_THT', reference: 'R2', value: '1k', x: mm(40), y: 0, rotation: 0, layer: 'F.Cu' };
    const aPad = padAbsPosition(a, getFootprint('R_THT').pads[1]); // (5, 0)
    const bPad = padAbsPosition(b, getFootprint('R_THT').pads[0]); // (35, 0)
    const viaPos = { x: mm(20), y: mm(0) };
    const proj: ProjectSnapshot = {
      ...blankProject(), boardWidth: mm(80), boardHeight: mm(60),
      components: [a, b],
      tracks: [
        { id: uid('trk'), netId: 'net_1', layer: 'F.Cu', width: mil(20), points: [aPad, viaPos] },
        { id: uid('trk'), netId: 'net_1', layer: 'B.Cu', width: mil(20), points: [viaPos, bPad] },
      ],
      vias: [{ id: uid('via'), netId: 'net_1', x: viaPos.x, y: viaPos.y, diameter: mm(1), drill: mm(0.5) }],
      nets: [{ id: 'net_1', name: 'NET', members: [`${a.id}/2`, `${b.id}/1`] }],
    };
    expect(runDrc(proj).filter((v) => v.type === 'unrouted')).toHaveLength(0);
  });

  it('SMD-площадка верхнего слоя не считается соединённой с дорожкой нижнего слоя', () => {
    // топологически эквивалентно предыдущему тесту, но площадки SMD (только F.Cu)
    const r: PlacedComponent = { id: uid('cmp'), footprintId: 'R0805', reference: 'R1', value: '1k', x: 0, y: 0, rotation: 0, layer: 'F.Cu' };
    const c: PlacedComponent = { id: uid('cmp'), footprintId: 'C0805', reference: 'C1', value: '1nF', x: mm(30), y: 0, rotation: 0, layer: 'F.Cu' };
    const rPad = padAbsPosition(r, getFootprint('R0805').pads[1]);
    const cPad = padAbsPosition(c, getFootprint('C0805').pads[0]);
    const viaPos = { x: mm(15), y: mm(0) };
    const proj: ProjectSnapshot = {
      ...blankProject(), boardWidth: mm(80), boardHeight: mm(60),
      components: [r, c],
      tracks: [
        { id: uid('trk'), netId: 'net_1', layer: 'F.Cu', width: mil(20), points: [rPad, viaPos] },
        { id: uid('trk'), netId: 'net_1', layer: 'B.Cu', width: mil(20), points: [viaPos, cPad] },
      ],
      vias: [{ id: uid('via'), netId: 'net_1', x: viaPos.x, y: viaPos.y, diameter: mm(1), drill: mm(0.5) }],
      nets: [{ id: 'net_1', name: 'NET', members: [`${r.id}/2`, `${c.id}/1`] }],
    };
    expect(runDrc(proj).filter((v) => v.type === 'unrouted')).toHaveLength(1);
  });
});

describe('DRC — прочее', () => {
  it('courtyard пересекаются — предупреждение', () => {
    const a: PlacedComponent = { id: uid('cmp'), footprintId: 'R0805', reference: 'R1', value: '1k', x: 0, y: 0, rotation: 0, layer: 'F.Cu' };
    const b: PlacedComponent = { id: uid('cmp'), footprintId: 'C0805', reference: 'C1', value: '1nF', x: mm(1), y: 0, rotation: 0, layer: 'F.Cu' };
    const proj: ProjectSnapshot = { ...blankProject(), boardWidth: mm(80), boardHeight: mm(60), components: [a, b] };
    expect(runDrc(proj).filter((v) => v.type === 'courtyard')).toHaveLength(1);
  });

  it('элемент за контуром платы — предупреждение', () => {
    const a: PlacedComponent = { id: uid('cmp'), footprintId: 'R0805', reference: 'R9', value: '1k', x: mm(100), y: 0, rotation: 0, layer: 'F.Cu' };
    const proj: ProjectSnapshot = { ...blankProject(), boardWidth: mm(80), boardHeight: mm(60), components: [a] };
    expect(runDrc(proj).filter((v) => v.type === 'edge').length).toBeGreaterThanOrEqual(1);
  });

  it('слишком тонкая дорожка — нарушение минимальной ширины', () => {
    const base = cleanProject();
    base.tracks[0].width = mil(4);
    expect(runDrc(base).filter((v) => v.type === 'min-width')).toHaveLength(1);
  });
});
