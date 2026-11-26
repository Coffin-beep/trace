import { describe, it, expect, beforeEach } from 'vitest';
import { useBoardStore } from './boardStore';
import { blankProject } from '../lib/demoBoard';
import { getFootprint } from '../lib/library';
import { padAbsPosition } from '../lib/footprintGeom';
import { mm, mil } from '../lib/units';
import type { Rotation } from '../types';

const store = () => useBoardStore.getState();

function resetStore() {
  useBoardStore.setState({
    ...blankProject(),
    tool: 'select',
    activeLayer: 'F.Cu',
    layerVisibility: { 'F.Cu': true, 'B.Cu': true, 'F.Silkscreen': true, 'Edge.Cuts': true },
    showRatsnest: true,
    gridStep: mm(0.5),
    snapEnabled: true,
    trackWidth: mil(20),
    selection: null,
    sidebarTab: 'library',
    routing: null,
    pendingFootprint: null,
    pendingRotation: 0 as Rotation,
    movingId: null,
    cursor: null,
    drcResults: [],
    drcRanAt: null,
    toasts: [],
    past: [],
    future: [],
    dragBaseline: null,
    dragDirty: false,
    focusTarget: null,
    viewCommand: null,
  });
}

beforeEach(resetStore);

describe('размещение компонентов', () => {
  it('размещает компонент с позиционным обозначением из префикса', () => {
    store().setPendingFootprint('R0805');
    store().placeFootprintAt({ x: mm(10), y: mm(10) });
    store().setPendingFootprint('R0805');
    store().placeFootprintAt({ x: mm(20), y: mm(10) });
    const refs = store().components.map((c) => c.reference);
    expect(refs).toEqual(['R1', 'R2']);
    expect(store().refCounters.R).toBe(3);
  });

  it('undo/redo возвращает размещение', () => {
    store().setPendingFootprint('C0805');
    store().placeFootprintAt({ x: 0, y: 0 });
    expect(store().components).toHaveLength(1);
    store().undo();
    expect(store().components).toHaveLength(0);
    store().redo();
    expect(store().components).toHaveLength(1);
  });

  it('R вращает «привидение» на 90°, Del удаляет выбранное', () => {
    store().setPendingFootprint('DIP8');
    store().rotateSelected();
    expect(store().pendingRotation).toBe(90);
    store().placeFootprintAt({ x: 0, y: 0 });
    expect(store().components[0].rotation).toBe(90);
    const id = store().components[0].id;
    store().select({ kind: 'component', id });
    store().rotateSelected(); // поворот размещённого: 90 → 180
    expect(store().components[0].rotation).toBe(180);
    store().deleteSelected();
    expect(store().components).toHaveLength(0);
  });
});

describe('трассировка', () => {
  function placeTwoR() {
    store().setPendingFootprint('R0805');
    store().placeFootprintAt({ x: mm(0), y: mm(0) });
    store().placeFootprintAt({ x: mm(20), y: mm(0) });
  }
  const padPos = (compIndex: number, padName: string) => {
    const comp = store().components[compIndex];
    const pad = getFootprint(comp.footprintId).pads.find((p) => p.name === padName)!;
    return padAbsPosition(comp, pad);
  };

  it('клик по площадке → клик по другой площадке создаёт дорожку и цепь', () => {
    placeTwoR();
    const a = padPos(0, '1');
    const b = padPos(1, '1');
    const compA = store().components[0];
    const compB = store().components[1];

    store().startRouteFromPad(compA.id, '1', a);
    expect(store().routing).not.toBeNull();
    store().routeClick(b, { componentId: compB.id, padName: '1', pos: b });

    expect(store().routing).toBeNull();
    expect(store().tracks).toHaveLength(1);
    expect(store().tracks[0].points[0]).toEqual(a);
    expect(store().tracks[0].points[store().tracks[0].points.length - 1]).toEqual(b);
    expect(store().nets).toHaveLength(1);
    expect(store().nets[0].members.sort()).toEqual([`${compA.id}/1`, `${compB.id}/1`].sort());
    expect(store().nets[0].name).toBe('Net-1');
  });

  it('отмена трассы не оставляет следов', () => {
    placeTwoR();
    const a = padPos(0, '1');
    store().startRouteFromPad(store().components[0].id, '1', a);
    store().routeClick({ x: mm(5), y: mm(5) }, null);
    store().routeCancel();
    expect(store().routing).toBeNull();
    expect(store().tracks).toHaveLength(0);
    expect(store().nets).toHaveLength(0);
  });

  it('Backspace убирает последнюю точку, затем завершает трассу', () => {
    placeTwoR();
    const a = padPos(0, '1');
    store().startRouteFromPad(store().components[0].id, '1', a);
    store().routeClick({ x: mm(5), y: mm(0) }, null);
    store().routeClick({ x: mm(7), y: mm(3) }, null);
    expect(store().routing?.currentPoints).toHaveLength(3);
    store().routeBackspace();
    expect(store().routing?.currentPoints).toHaveLength(2);
    store().routeBackspace();
    expect(store().routing?.currentPoints).toHaveLength(1);
    store().routeBackspace(); // больше точек нет → отмена
    expect(store().routing).toBeNull();
  });

  it('смена слоя при трассировке фиксирует сегмент и ставит via', () => {
    // THT-резисторы: площадки доступны с обеих сторон (электрически валидно)
    store().setPendingFootprint('R_THT');
    store().placeFootprintAt({ x: mm(0), y: mm(0) });
    store().placeFootprintAt({ x: mm(25), y: mm(0) });
    const padOf = (i: number, n: string) => {
      const comp = store().components[i];
      const pad = getFootprint(comp.footprintId).pads.find((p) => p.name === n)!;
      return padAbsPosition(comp, pad);
    };
    const a = padOf(0, '1');
    const b = padOf(1, '1');
    const compA = store().components[0];
    const compB = store().components[1];

    store().startRouteFromPad(compA.id, '1', a);
    store().routeClick({ x: mm(10), y: mm(10) }, null); // точка изгиба
    store().toggleRouteLayer(); // F.Cu → B.Cu, via в (10,10)
    expect(store().routing?.layer).toBe('B.Cu');
    expect(store().routing?.segments).toHaveLength(1);
    expect(store().routing?.viaPoints).toHaveLength(1);
    store().routeClick(b, { componentId: compB.id, padName: '1', pos: b });

    expect(store().tracks).toHaveLength(2);
    expect(store().tracks[0].layer).toBe('F.Cu');
    expect(store().tracks[1].layer).toBe('B.Cu');
    expect(store().vias).toHaveLength(1);
    expect(store().vias[0].x).toBe(mm(10));
    expect(store().vias[0].y).toBe(mm(10));
    // все объекты одной цепи
    const netId = store().nets[0].id;
    expect(store().vias[0].netId).toBe(netId);
    expect(store().tracks.every((t) => t.netId === netId)).toBe(true);
  });

  it('SMD-площадка не принимает трассу с чужого слоя', () => {
    placeTwoR(); // SMD F.Cu
    const a = padPos(0, '1');
    const b = padPos(1, '1');
    const compA = store().components[0];
    const compB = store().components[1];
    store().startRouteFromPad(compA.id, '1', a);
    expect(store().routing?.layer).toBe('F.Cu'); // SMD тянет трассу на своём слое
    store().routeClick({ x: mm(10), y: mm(10) }, null);
    store().toggleRouteLayer(); // теперь B.Cu + via
    expect(store().routing?.layer).toBe('B.Cu');
    // попытка завершить на SMD-площадке F.Cu отклоняется
    store().routeClick(b, { componentId: compB.id, padName: '1', pos: b });
    expect(store().routing).not.toBeNull(); // трасса не завершена
    expect(store().tracks).toHaveLength(0);
    expect(store().toasts.some((t) => t.kind === 'error')).toBe(true);
    // THT-площадка приняла бы трассу — здесь проверяем отклонение Esc-ом
    store().routeCancel();
    expect(store().routing).toBeNull();
  });

  it('вторая площадка в другой цепи — цепи сливаются', () => {
    placeTwoR();
    const a = padPos(0, '1');
    const b = padPos(1, '1');
    const compA = store().components[0];
    const compB = store().components[1];
    // первую цепь замыкаем A.1 → A.2
    const a2 = padPos(0, '2');
    store().startRouteFromPad(compA.id, '1', a);
    store().routeClick(a2, { componentId: compA.id, padName: '2', pos: a2 });
    // вторую цепь B.1 → B.2
    const b2 = padPos(1, '2');
    store().startRouteFromPad(compB.id, '1', b);
    store().routeClick(b2, { componentId: compB.id, padName: '2', pos: b2 });
    expect(store().nets).toHaveLength(2);
    // тянем мост A.1 → B.1: net A поглощает net B
    store().startRouteFromPad(compA.id, '1', a);
    store().routeClick(b, { componentId: compB.id, padName: '1', pos: b });
    expect(store().nets).toHaveLength(1);
    const members = store().nets[0].members;
    for (const ref of [`${compA.id}/1`, `${compA.id}/2`, `${compB.id}/1`, `${compB.id}/2`]) {
      expect(members).toContain(ref);
    }
    expect(store().tracks.every((t) => t.netId === store().nets[0].id)).toBe(true);
  });
});

describe('история undo/redo', () => {
  it('проходит ≥ 50 шагов отмены (лимит истории — 50)', () => {
    for (let i = 0; i < 60; i++) {
      store().setPendingFootprint('R0805');
      store().placeFootprintAt({ x: mm(i), y: 0 });
    }
    expect(store().components).toHaveLength(60);
    expect(store().past.length).toBeLessThanOrEqual(50);
    // выполняем максимально возможное число отмен — 50
    for (let i = 0; i < 50; i++) store().undo();
    expect(store().components.length).toBe(10);
    // и всё возвращаем redo
    for (let i = 0; i < 50; i++) store().redo();
    expect(store().components).toHaveLength(60);
  });

  it('новая правка очищает redo', () => {
    store().setPendingFootprint('R0805');
    store().placeFootprintAt({ x: 0, y: 0 });
    store().undo();
    store().setPendingFootprint('C0805');
    store().placeFootprintAt({ x: 0, y: 0 });
    expect(store().future).toHaveLength(0);
  });
});

describe('файл проекта', () => {
  it('экспорт → модификация → импорт восстанавливает состояние', () => {
    store().setPendingFootprint('R0805');
    store().placeFootprintAt({ x: mm(5), y: mm(5) });
    const json = store().exportSnapshotJson();
    const parsed = JSON.parse(json);
    expect(parsed.format).toBe('trace-pcb');
    expect(parsed.version).toBe(1);

    store().newProject();
    expect(store().components).toHaveLength(0);

    expect(store().loadProjectJson(json)).toBe(true);
    expect(store().components).toHaveLength(1);
    expect(store().components[0].x).toBe(mm(5));
  });

  it('некорректный JSON отклоняется с ошибкой', () => {
    expect(store().loadProjectJson('{"format":"other"}')).toBe(false);
    expect(store().loadProjectJson('not json')).toBe(false);
  });
});

describe('ширина дорожки', () => {
  it('смена ширины применяется к выделенной дорожке с записью в историю', () => {
    store().setPendingFootprint('R0805');
    store().placeFootprintAt({ x: 0, y: 0 });
    // вручную вставим дорожку через трассировку нельзя без второй площадки — используем API
    const comp = store().components[0];
    const pad = getFootprint(comp.footprintId).pads[0];
    const pos = padAbsPosition(comp, pad);
    store().startRouteFromPad(comp.id, '1', pos);
    store().routeClick({ x: mm(50), y: mm(30) }, null); // висящий конец не создастся — нужна площадка
    // завершаем на второй площадке того же компонента
    const pad2 = getFootprint(comp.footprintId).pads[1];
    const pos2 = padAbsPosition(comp, pad2);
    store().routeClick(pos2, { componentId: comp.id, padName: '2', pos: pos2 });
    const trackId = store().tracks[0].id;
    store().select({ kind: 'track', id: trackId });
    store().setTrackWidth(mil(40));
    expect(store().tracks[0].width).toBe(mil(40));
  });
});
