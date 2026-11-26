import { create } from 'zustand';
import type {
  CopperLayer, LayerId, Nm, Net, PlacedComponent, ProjectSnapshot, Rotation, RouteState,
  Selection, Tool, Track, Via, Pt,
} from '../types';
import { mm, mil, uid } from '../lib/units';
import { getFootprint } from '../lib/library';
import { blankProject, buildDemoBoard } from '../lib/demoBoard';
import { runDrc, type DrcViolation } from '../lib/drc';
import { padRef } from '../lib/footprintGeom';

export type SidebarTab = 'library' | 'layers' | 'drc';
export type ViewCommandType = 'fit' | 'zoomIn' | 'zoomOut';
export interface Toast { id: number; message: string; kind: 'info' | 'success' | 'error' }

const HISTORY_LIMIT = 50;

const snapshotOf = (s: ProjectSnapshot): ProjectSnapshot => structuredClone({
  boardName: s.boardName,
  boardWidth: s.boardWidth,
  boardHeight: s.boardHeight,
  components: s.components,
  tracks: s.tracks,
  vias: s.vias,
  nets: s.nets,
  refCounters: s.refCounters,
  netCounter: s.netCounter,
});

export interface BoardState extends ProjectSnapshot {
  // ---- UI state (не входит в историю) ----
  tool: Tool;
  activeLayer: CopperLayer;
  layerVisibility: Record<LayerId, boolean>;
  showRatsnest: boolean;
  gridStep: Nm;
  snapEnabled: boolean;
  trackWidth: Nm;
  selection: Selection | null;
  sidebarTab: SidebarTab;
  routing: RouteState | null;
  pendingFootprint: string | null;
  pendingRotation: Rotation;
  cursor: Pt | null;
  zoom: number;
  drcResults: DrcViolation[];
  drcRanAt: number | null;
  focusTarget: { x: Nm; y: Nm; nonce: number } | null;
  viewCommand: { type: ViewCommandType; nonce: number } | null;
  toasts: Toast[];
  past: ProjectSnapshot[];
  future: ProjectSnapshot[];
  /** Временный снимок начала drag/move */
  dragBaseline: ProjectSnapshot | null;
  dragDirty: boolean;
  /** ID компонента, подклеенного к курсору командой «M» */
  movingId: string | null;

  // ---- actions ----
  pushToast: (message: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;

  setTool: (tool: Tool) => void;
  setActiveLayer: (layer: CopperLayer) => void;
  toggleLayerVisibility: (layer: LayerId) => void;
  toggleRatsnest: () => void;
  setGridStep: (step: Nm) => void;
  cycleGridStep: () => void;
  setSnapEnabled: (v: boolean) => void;
  setTrackWidth: (w: Nm) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setBoardName: (name: string) => void;
  setBoardSize: (widthMm: number, heightMm: number) => void;
  setCursor: (p: Pt | null) => void;
  setZoom: (z: number) => void;
  dispatchViewCommand: (type: ViewCommandType) => void;
  focusOn: (x: Nm, y: Nm) => void;

  // placement / editing
  setPendingFootprint: (footprintId: string | null) => void;
  rotatePending: (dir?: 1 | -1) => void;
  placeFootprintAt: (at: Pt, explicitRotation?: Rotation) => void;
  rotateSelected: () => void;
  deleteSelected: () => void;
  select: (sel: Selection | null) => void;

  // drag & drop перемещение (транзиентно, коммит в конце)
  beginDrag: () => void;
  updateDraggedComponent: (id: string, pos: Pt) => void;
  endDrag: () => void;
  cancelDrag: () => void;
  /** Команда «M» из KiCad: компонент под курсором до следующего клика */
  beginMoveSelected: () => void;

  // routing
  startRouteFromPad: (componentId: string, padName: string, padPos: Pt) => void;
  routeClick: (at: Pt, padHit: { componentId: string; padName: string; pos: Pt } | null) => void;
  toggleRouteLayer: () => void;
  routeBackspace: () => void;
  routeCancel: () => void;

  // history
  undo: () => void;
  redo: () => void;

  // DRC & export & files
  runDrcCheck: () => void;
  clearDrc: () => void;
  exportSnapshotJson: () => string;
  loadProjectJson: (json: string) => boolean;
  loadDemoProject: () => void;
  newProject: () => void;
}

let toastId = 1;

function emptyProjectWithMeta(): ProjectSnapshot {
  return blankProject();
}

export const useBoardStore = create<BoardState>()((set, get) => {
  /** Применить изменение проекта с записью в историю */
  const commit = (mutate: (draft: ProjectSnapshot) => void) => {
    const s = get();
    const prev = snapshotOf(s);
    const draft = structuredClone(prev);
    mutate(draft);
    // Сохраняем выделение, если выделенный объект остался жив
    let selection = s.selection;
    if (selection) {
      const alive =
        selection.kind === 'component' ? draft.components.some((c) => c.id === selection!.id)
        : selection.kind === 'track' ? draft.tracks.some((t) => t.id === selection!.id)
        : draft.vias.some((v) => v.id === selection!.id);
      if (!alive) selection = null;
    }
    set({
      ...draft,
      past: [...s.past.slice(-(HISTORY_LIMIT - 1)), prev],
      future: [],
      drcResults: [],
      drcRanAt: null,
      selection,
    });
  };

  const findNetOfPad = (s: ProjectSnapshot, ref: string): Net | undefined =>
    s.nets.find((n) => n.members.includes(ref));

  /** Слой площадки: SMD — слой компонента, THT ('through') — любой */
  const padCopperLayer = (s: ProjectSnapshot, componentId: string, padName: string): CopperLayer | 'through' | null => {
    const comp = s.components.find((c) => c.id === componentId);
    if (!comp) return null;
    const fp = getFootprint(comp.footprintId);
    const pad = fp.pads.find((p) => p.name === padName);
    if (!pad) return null;
    return pad.layer === 'through' ? 'through' : comp.layer;
  };

  const pruneNets = (s: ProjectSnapshot) => {
    const used = new Set<string>();
    s.tracks.forEach((t) => t.netId && used.add(t.netId));
    s.vias.forEach((v) => v.netId && used.add(v.netId));
    s.nets = s.nets.filter((n) => n.members.length > 0 || used.has(n.id));
  };

  return {
    ...emptyProjectWithMeta(),

    // ---- UI defaults ----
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
    pendingRotation: 0,
    cursor: null,
    zoom: 10,
    drcResults: [],
    drcRanAt: null,
    focusTarget: null,
    viewCommand: null,
    toasts: [],
    past: [],
    future: [],
    dragBaseline: null,
    dragDirty: false,
    movingId: null,

    pushToast: (message, kind = 'info') =>
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id: toastId++, message, kind }] })),
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    setTool: (tool) => set({ tool }),
    setActiveLayer: (layer) => set({ activeLayer: layer }),
    toggleLayerVisibility: (layer) =>
      set((s) => ({ layerVisibility: { ...s.layerVisibility, [layer]: !s.layerVisibility[layer] } })),
    toggleRatsnest: () => set((s) => ({ showRatsnest: !s.showRatsnest })),
    setGridStep: (gridStep) => set({ gridStep }),
    cycleGridStep: () =>
      set((s) => {
        const steps = [mm(0.1), mm(0.5), mm(1.0)];
        const idx = steps.findIndex((v) => v === s.gridStep);
        return { gridStep: steps[(idx + 1) % steps.length] };
      }),
    setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
    setTrackWidth: (w) => {
      const s = get();
      // Если выделена дорожка — меняем её ширину с записью в историю
      if (s.selection?.kind === 'track') {
        const id = s.selection.id;
        commit((d) => {
          const t = d.tracks.find((t) => t.id === id);
          if (t) t.width = w;
        });
      }
      set({ trackWidth: w });
    },
    setSidebarTab: (sidebarTab) => set({ sidebarTab }),
    setBoardName: (boardName) => set({ boardName }),
    setBoardSize: (widthMm, heightMm) =>
      commit((d) => {
        d.boardWidth = mm(Math.max(10, widthMm));
        d.boardHeight = mm(Math.max(10, heightMm));
      }),
    setCursor: (cursor) => set({ cursor }),
    setZoom: (zoom) => set({ zoom }),
    dispatchViewCommand: (type) => set({ viewCommand: { type, nonce: Date.now() } }),
    focusOn: (x, y) => set({ focusTarget: { x, y, nonce: Date.now() } }),

    select: (selection) => set({ selection }),

    setPendingFootprint: (footprintId) =>
      set({ pendingFootprint: footprintId, pendingRotation: 0, selection: null }),

    rotatePending: (dir = 1) =>
      set((s) => ({ pendingRotation: (((s.pendingRotation + dir * 90) % 360) + 360) % 360 as Rotation })),

    placeFootprintAt: (at, explicitRotation) => {
      const s = get();
      const footprintId = s.pendingFootprint;
      if (!footprintId) return;
      const fp = getFootprint(footprintId);
      const prefix = fp.prefix;
      const counter = s.refCounters[prefix] ?? 1;
      const reference = `${prefix}${counter}`;
      const newId = uid('cmp');
      commit((d) => {
        const c: PlacedComponent = {
          id: newId,
          footprintId,
          reference,
          value: fp.value,
          x: at.x,
          y: at.y,
          rotation: explicitRotation ?? s.pendingRotation,
          layer: 'F.Cu',
        };
        d.components.push(c);
        d.refCounters[prefix] = counter + 1;
      });
      set({ selection: { kind: 'component', id: newId } });
      get().pushToast(`${reference} размещён (${fp.name})`, 'success');
    },

    rotateSelected: () => {
      const s = get();
      if (s.selection?.kind === 'component') {
        const id = s.selection.id;
        commit((d) => {
          const c = d.components.find((c) => c.id === id);
          if (c) c.rotation = (((c.rotation + 90) % 360) as Rotation);
        });
        return;
      }
      if (s.pendingFootprint) {
        s.rotatePending(1);
      }
    },

    deleteSelected: () => {
      const s = get();
      const sel = s.selection;
      if (!sel) return;
      commit((d) => {
        if (sel.kind === 'component') {
          const doomed = d.components.find((c) => c.id === sel.id);
          d.components = d.components.filter((c) => c.id !== sel.id);
          if (doomed) {
            for (const net of d.nets) {
              net.members = net.members.filter((ref) => ref.split('/')[0] !== doomed.id);
            }
            pruneNets(d);
          }
        } else if (sel.kind === 'track') {
          d.tracks = d.tracks.filter((t) => t.id !== sel.id);
          pruneNets(d);
        } else if (sel.kind === 'via') {
          d.vias = d.vias.filter((v) => v.id !== sel.id);
          pruneNets(d);
        }
      });
    },

    beginDrag: () => {
      const s = get();
      set({ dragBaseline: snapshotOf(s), dragDirty: false });
    },
    updateDraggedComponent: (id, pos) => {
      const s = get();
      set({
        dragDirty: true,
        components: s.components.map((c) => (c.id === id ? { ...c, x: pos.x, y: pos.y } : c)),
      });
    },
    endDrag: () => {
      const s = get();
      if (s.dragBaseline && s.dragDirty) {
        set({
          past: [...s.past.slice(-(HISTORY_LIMIT - 1)), s.dragBaseline],
          future: [],
          drcResults: [],
          drcRanAt: null,
          dragBaseline: null,
          dragDirty: false,
          movingId: null,
        });
      } else {
        set({ dragBaseline: null, dragDirty: false, movingId: null });
      }
    },
    cancelDrag: () => {
      const s = get();
      if (s.dragBaseline) {
        const b = s.dragBaseline;
        set({
          ...b,
          dragBaseline: null,
          dragDirty: false,
          movingId: null,
        });
      } else {
        set({ movingId: null });
      }
    },
    beginMoveSelected: () => {
      const s = get();
      if (s.selection?.kind !== 'component') return;
      if (s.movingId) return;
      s.beginDrag();
      set({ movingId: s.selection.id, tool: 'select' });
    },

    // ================= ROUTING =================
    startRouteFromPad: (componentId, padName, padPos) => {
      const s = get();
      if (s.routing) return;
      const ref = padRef(componentId, padName);
      const existing = findNetOfPad(s, ref);
      const isNew = !existing;
      const name = existing?.name ?? `Net-${s.netCounter + 1}`;
      const id = existing?.id ?? uid('net');
      // SMD-площадка тянет трассу на своём слое (как в KiCad)
      const padLayer = padCopperLayer(s, componentId, padName);
      const startLayer: CopperLayer = padLayer === 'F.Cu' || padLayer === 'B.Cu' ? padLayer : s.activeLayer;
      set({
        tool: 'route',
        routing: {
          netId: id,
          netName: name,
          netIsNew: isNew,
          startPadRef: ref,
          segments: [],
          viaPoints: [],
          layer: startLayer,
          width: s.trackWidth,
          currentPoints: [padPos],
        },
        activeLayer: startLayer,
        selection: null,
      });
    },

    routeClick: (at, padHit) => {
      const s = get();
      const r = s.routing;
      if (!r) return;

      if (padHit) {
        const endPadLayer = padCopperLayer(s, padHit.componentId, padHit.padName);
        // SMD-площадка на чужом слое не принимает трассу — нужна via или смена слоя
        if ((endPadLayer === 'F.Cu' || endPadLayer === 'B.Cu') && endPadLayer !== r.layer) {
          get().pushToast(
            `Площадка ${padHit.padName} на слое ${endPadLayer}, трасса на ${r.layer}. Смените слой (L / *) — через via.`,
            'error',
          );
          return;
        }
        // Завершение трассы на площадке
        const endRef = padRef(padHit.componentId, padHit.padName);
        const segments = [...r.segments];
        const points = [...r.currentPoints];
        // последняя точка — центр площадки
        const last = points[points.length - 1];
        if (!last || Math.hypot(last.x - padHit.pos.x, last.y - padHit.pos.y) > 1) {
          points.push(padHit.pos);
        } else {
          points[points.length - 1] = padHit.pos;
        }
        if (points.length >= 2) {
          segments.push({ layer: r.layer, points });
        }
        const startRef = r.startPadRef;
        const netId = r.netId;
        const netName = r.netName;
        const netIsNew = r.netIsNew;

        commit((d) => {
          // 1) Материализуем новую цепь
          let targetNetId = netId;
          if (netIsNew) {
            d.nets.push({ id: netId, name: netName, members: [] });
            d.netCounter += 1;
          }
          const target = d.nets.find((n) => n.id === targetNetId)!;

          // 2) Если вторая площадка уже в другой цепи — сливаем
          const otherNet = d.nets.find((n) => n.id !== targetNetId && n.members.includes(endRef));
          if (otherNet) {
            // переносим дорожки и via из otherNet в targetNetId
            for (const t of d.tracks) if (t.netId === otherNet.id) t.netId = targetNetId;
            for (const v of d.vias) if (v.netId === otherNet.id) v.netId = targetNetId;
            target.members = [...new Set([...target.members, ...otherNet.members, endRef, startRef])];
            d.nets = d.nets.filter((n) => n.id !== otherNet.id);
          } else {
            target.members = [...new Set([...target.members, startRef, endRef])];
          }

          // 3) Создаём дорожки
          for (const seg of segments) {
            const t: Track = { id: uid('trk'), netId: targetNetId, layer: seg.layer, width: r.width, points: seg.points };
            d.tracks.push(t);
          }
          // 4) Создаём via
          for (const p of r.viaPoints) {
            const v: Via = { id: uid('via'), netId: targetNetId, x: p.x, y: p.y, diameter: mm(1.0), drill: mm(0.5) };
            d.vias.push(v);
          }
          pruneNets(d);
        });
        set({ routing: null });
        return;
      }

      // Обычная точка дорожки
      const last = r.currentPoints[r.currentPoints.length - 1];
      if (last && last.x === at.x && last.y === at.y) return;
      set({ routing: { ...r, currentPoints: [...r.currentPoints, at] } });
    },

    toggleRouteLayer: () => {
      const s = get();
      const r = s.routing;
      if (!r) {
        // вне трассировки — просто переключаем активный слой
        set({ activeLayer: s.activeLayer === 'F.Cu' ? 'B.Cu' : 'F.Cu' });
        return;
      }
      const other: CopperLayer = r.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu';
      if (r.currentPoints.length >= 2) {
        // Фиксируем сегмент на текущем слое, ставим via в конце
        const lastPoint = r.currentPoints[r.currentPoints.length - 1];
        set({
          routing: {
            ...r,
            segments: [...r.segments, { layer: r.layer, points: r.currentPoints }],
            viaPoints: [...r.viaPoints, lastPoint],
            currentPoints: [lastPoint],
            layer: other,
          },
          activeLayer: other,
        });
      } else {
        // Медь ещё не «проложена» — просто меняем слой без via
        set({ routing: { ...r, layer: other }, activeLayer: other });
      }
    },

    routeBackspace: () => {
      const s = get();
      const r = s.routing;
      if (!r) return;
      if (r.currentPoints.length > 1) {
        set({ routing: { ...r, currentPoints: r.currentPoints.slice(0, -1) } });
        return;
      }
      // Текущий сегмент состоит из одной точки — откатываем via и предыдущий сегмент
      if (r.segments.length > 0 && r.viaPoints.length === r.segments.length) {
        const segments = [...r.segments];
        const last = segments.pop()!;
        set({
          routing: {
            ...r,
            segments,
            viaPoints: r.viaPoints.slice(0, -1),
            currentPoints: last.points,
            layer: last.layer,
          },
          activeLayer: last.layer,
        });
        return;
      }
      // Больше откатывать нечего — отменяем трассировку
      set({ routing: null });
    },

    routeCancel: () => set({ routing: null }),

    // ================= HISTORY =================
    undo: () => {
      const s = get();
      if (s.past.length === 0) return;
      const prev = s.past[s.past.length - 1];
      const current = snapshotOf(s);
      set({
        ...structuredClone(prev),
        past: s.past.slice(0, -1),
        future: [current, ...s.future].slice(0, HISTORY_LIMIT),
        selection: null,
        drcResults: [],
        drcRanAt: null,
      });
    },
    redo: () => {
      const s = get();
      if (s.future.length === 0) return;
      const next = s.future[0];
      const current = snapshotOf(s);
      set({
        ...structuredClone(next),
        past: [...s.past.slice(-(HISTORY_LIMIT - 1)), current],
        future: s.future.slice(1),
        selection: null,
        drcResults: [],
        drcRanAt: null,
      });
    },

    // ================= DRC / FILES =================
    runDrcCheck: () => {
      const s = get();
      const violations = runDrc(snapshotOf(s));
      const errors = violations.filter((v) => v.severity === 'error').length;
      const warnings = violations.length - errors;
      set({ drcResults: violations, drcRanAt: Date.now(), sidebarTab: 'drc' });
      get().pushToast(
        violations.length === 0
          ? 'DRC: ошибок не найдено ✓'
          : `DRC: найдено ${errors} ошибок, ${warnings} предупреждений`,
        violations.length === 0 ? 'success' : 'error',
      );
    },
    clearDrc: () => set({ drcResults: [], drcRanAt: null }),

    exportSnapshotJson: () => {
      const s = get();
      const file = { format: 'trace-pcb' as const, version: 1 as const, ...snapshotOf(s) };
      return JSON.stringify(file, null, 2);
    },

    loadProjectJson: (json) => {
      try {
        const parsed = JSON.parse(json) as Partial<ProjectSnapshot> & { format?: string; version?: number };
        if (parsed.format !== 'trace-pcb') throw new Error('Неверный формат файла (ожидается trace-pcb)');
        if (parsed.version !== 1) throw new Error(`Неподдерживаемая версия: ${String(parsed.version)}`);
        for (const key of ['components', 'tracks', 'vias', 'nets'] as const) {
          if (!Array.isArray(parsed[key])) throw new Error(`Повреждённый раздел «${key}»`);
        }
        // Отфильтровываем компоненты с неизвестными корпусами
        const components = (parsed.components ?? []).filter((c) => {
          try { getFootprint(c.footprintId); return true; } catch { return false; }
        });
        const next: ProjectSnapshot = {
          boardName: typeof parsed.boardName === 'string' ? parsed.boardName : 'Загруженная плата',
          boardWidth: typeof parsed.boardWidth === 'number' ? parsed.boardWidth : mm(80),
          boardHeight: typeof parsed.boardHeight === 'number' ? parsed.boardHeight : mm(60),
          components,
          tracks: parsed.tracks ?? [],
          vias: parsed.vias ?? [],
          nets: parsed.nets ?? [],
          refCounters: parsed.refCounters ?? {},
          netCounter: typeof parsed.netCounter === 'number' ? parsed.netCounter : (parsed.nets?.length ?? 0),
        };
        commit((d) => Object.assign(d, next));
        get().dispatchViewCommand('fit');
        get().pushToast('Проект загружен', 'success');
        return true;
      } catch (e) {
        get().pushToast(`Ошибка загрузки: ${e instanceof Error ? e.message : String(e)}`, 'error');
        return false;
      }
    },

    loadDemoProject: () => {
      const demo = buildDemoBoard();
      commit((d) => Object.assign(d, demo));
      set({ tool: 'select', routing: null, pendingFootprint: null });
      get().dispatchViewCommand('fit');
      get().pushToast('Загружен пример «Демо-плата Trace» (есть ошибки DRC)', 'success');
    },

    newProject: () => {
      commit((d) => Object.assign(d, blankProject()));
      set({ tool: 'select', routing: null, pendingFootprint: null, selection: null });
      get().dispatchViewCommand('fit');
      get().pushToast('Новый пустой проект', 'info');
    },
  };
});
