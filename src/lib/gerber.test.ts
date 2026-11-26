import { describe, it, expect } from 'vitest';
import { generateGerbers, safeName } from './gerber';
import { buildDemoBoard, blankProject } from './demoBoard';
import { mm, mil, uid } from './units';
import type { ProjectSnapshot } from '../types';

function singleTrackProject(): ProjectSnapshot {
  const trk = {
    id: uid('trk'), netId: 'n1', layer: 'F.Cu' as const, width: mil(10),
    points: [
      { x: mm(-10), y: mm(-5) },
      { x: mm(0), y: mm(-5) },
      { x: mm(0), y: mm(7) },
    ],
  };
  return {
    ...blankProject(),
    boardName: 'Test Board',
    boardWidth: mm(40),
    boardHeight: mm(30),
    tracks: [trk],
    nets: [],
  };
}

describe('Gerber RS-274X', () => {
  const bundle = generateGerbers(singleTrackProject());
  const byName = (suffix: string) => bundle.files.find((f) => f.name.endsWith(suffix));

  it('генерирует 5 файлов (4 слоя + сверловка)', () => {
    expect(bundle.files.map((f) => f.name)).toEqual([
      'test-board-F_Cu.gbr',
      'test-board-B_Cu.gbr',
      'test-board-F_Silkscreen.gbr',
      'test-board-Edge_Cuts.gbr',
      'test-board-PTH.drl',
    ]);
  });

  it('в заголовке медного слоя — FSLAX46Y46, MOMM и X2-атрибут FileFunction', () => {
    const f = byName('F_Cu.gbr')!;
    expect(f.content).toContain('%FSLAX46Y46*%');
    expect(f.content).toContain('%MOMM*%');
    expect(f.content).toContain('%TF.FileFunction,Copper,L1,Top*%');
    expect(f.content).toContain('%LPD*%');
    expect(f.content).toContain('%TF.GenerationSoftware,ArenaTrace,TracePCBEditor,1.0.0*%');
  });

  it('B_Cu получает FileFunction Copper,L2,Bot', () => {
    expect(byName('B_Cu.gbr')!.content).toContain('%TF.FileFunction,Copper,L2,Bot*%');
  });

  it('апертуры определены до использования и имеют формат X2', () => {
    const f = byName('F_Cu.gbr')!;
    expect(f.content).toMatch(/%ADD10C,0\.254000\*%/); // 10 mil дорожка
    // все D-коды, используемые в теле, определены в заголовке
    const defined = new Set([...f.content.matchAll(/%ADD(\d+)/g)].map((m) => m[1]));
    const used = new Set([...f.content.matchAll(/\nD(\d+)\*/g)].map((m) => m[1]));
    for (const d of used) expect(defined.has(d)).toBe(true);
  });

  it('дорожка рисуется D01, координаты целые (1 LSB = 1 nm = 1e-6 mm)', () => {
    const f = byName('F_Cu.gbr')!;
    expect(f.content).toContain('X-10000000Y5000000D02*'); // (-10, +5) → Y инвертируется
    expect(f.content).toContain('X0Y5000000D01*');
    expect(f.content).toContain('X0Y-7000000D01*');
  });

  it('файл заканчивается M02', () => {
    for (const f of bundle.files) {
      if (f.name.endsWith('.gbr')) expect(f.content.trimEnd().endsWith('M02*')).toBe(true);
    }
  });

  it('Edge_Cuts — контур с атрибутом Profile', () => {
    const f = byName('Edge_Cuts.gbr')!;
    expect(f.content).toContain('%TF.FileFunction,Profile,NP*%');
    expect(f.content).toContain('D01*');
  });

  it('не содержит NaN/undefined', () => {
    for (const f of bundle.files) {
      expect(f.content).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it('демо-плата экспортируется целиком без NaN (дымовой тест)', () => {
    const demo = generateGerbers(buildDemoBoard());
    for (const f of demo.files) {
      expect(f.content.length).toBeGreaterThan(100);
      expect(f.content).not.toMatch(/NaN|undefined|Infinity/);
    }
    // в F_Cu есть вспышки площадок (D03)
    expect(demo.files.find((f) => f.name.endsWith('F_Cu.gbr'))!.content).toMatch(/D03\*/);
    // сверловка содержит инструменты T1..Tn и M30
    const drl = demo.files.find((f) => f.name.endsWith('.drl'))!;
    expect(drl.content).toContain('M48');
    expect(drl.content).toContain('METRIC');
    expect(drl.content).toMatch(/T1C\d+\.\d{3}/);
    expect(drl.content.trimEnd().endsWith('M30')).toBe(true);
  });

  it('safeName санитизирует имя файла', () => {
    expect(safeName('Моя плата!')).toBe('моя-плата');
    expect(safeName('  ')).toBe('board');
    expect(safeName('a__b--c')).toBe('a__b--c');
  });
});

describe('Excellon drill', () => {
  it('группирует отверстия по диаметрам и зеркалит Y', () => {
    const demo = generateGerbers(buildDemoBoard());
    const drl = demo.files.find((f) => f.name.endsWith('PTH.drl'))!.content;
    // через-хордные площадки: vias 0.5, DIP-8 0.8, кнопка 1.0, USB-C shield 1.1, монтажные 3.2
    expect(drl).toMatch(/T\dC0\.500/);
    expect(drl).toMatch(/T\dC0\.800/);
    expect(drl).toMatch(/T\dC3\.200/);
    expect(drl).toContain('G90');
  });
});
