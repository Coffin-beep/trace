import type { Nm, ProjectSnapshot, CopperLayer } from '../types';
import { DRC_CLEARANCE, DRC_MIN_TRACK_WIDTH, toMm, uid } from './units';
import { primitiveDistance, rotatedRectsOverlap } from './geometry';
import type { Primitive } from './geometry';
import { padPrimitive, courtyardWorld, resolvePadRef, padRef } from './footprintGeom';
import { getFootprint } from './library';

export type DrcType = 'clearance' | 'min-width' | 'unrouted' | 'dangling' | 'courtyard' | 'edge';

export interface DrcViolation {
  id: string;
  type: DrcType;
  severity: 'error' | 'warning';
  message: string;
  x: Nm;
  y: Nm;
  objectIds: string[];
}

/** Допуск «касания» для связности (1 мкм) — концы соединяются с площадками/переходами точно */
const TOUCH_EPS = 1_000;
const MAX_VIOLATIONS = 150;

interface CopObj {
  /** Родительский идентификатор: 'track:<id>' | 'via:<id>' | 'pad:<compId>:<pad>' */
  id: string;
  netId: string | null;
  layers: CopperLayer[];
  prim: Primitive;
  /** Подпись для сообщений */
  label: string;
}

function collectCopper(project: ProjectSnapshot): CopObj[] {
  const objs: CopObj[] = [];

  for (const track of project.tracks) {
    for (let i = 0; i < track.points.length - 1; i++) {
      objs.push({
        id: `track:${track.id}`,
        netId: track.netId,
        layers: [track.layer],
        prim: {
          kind: 'capsule',
          a: track.points[i],
          b: track.points[i + 1],
          r: Math.max(0, track.width / 2),
        },
        label: `дорожка ${track.width / 25_400} mil`,
      });
    }
  }

  for (const via of project.vias) {
    objs.push({
      id: `via:${via.id}`,
      netId: via.netId,
      layers: ['F.Cu', 'B.Cu'],
      prim: { kind: 'circle', x: via.x, y: via.y, r: via.diameter / 2 },
      label: 'переходное отверстие',
    });
  }

  for (const comp of project.components) {
    const fp = getFootprint(comp.footprintId);
    for (const pad of fp.pads) {
      const prim = padPrimitive(comp, pad);
      const through = pad.layer === 'through';
      objs.push({
        id: `pad:${comp.id}:${pad.name}`,
        // площадка принадлежит цепи через компоненты → определяем по members нета (ниже)
        netId: null, // перезаписывается в assignPadNets
        layers: through ? ['F.Cu', 'B.Cu'] : [comp.layer],
        prim,
        label: `площадка ${comp.reference}.${pad.name}`,
      });
    }
  }
  return objs;
}

/** Карта "compId/padName" -> netId по составу цепей */
function padNetMap(project: ProjectSnapshot): Map<string, string> {
  const m = new Map<string, string>();
  for (const net of project.nets) {
    for (const ref of net.members) m.set(ref, net.id);
  }
  return m;
}

export function runDrc(project: ProjectSnapshot): DrcViolation[] {
  const out: DrcViolation[] = [];
  const push = (v: Omit<DrcViolation, 'id'>): boolean => {
    if (out.length >= MAX_VIOLATIONS) return false;
    out.push({ ...v, id: uid('drc') });
    return true;
  };

  const netById = new Map(project.nets.map((n) => [n.id, n]));
  const padNets = padNetMap(project);
  const netName = (id: string | null): string =>
    id === null ? '(без цепи)' : (netById.get(id)?.name ?? '(без цепи)');

  /* ---------- DRC-1: минимальный зазор 6 mil ---------- */
  {
    const objs = collectCopper(project);
    // площадки получают netId из состава цепей
    for (const o of objs) {
      if (o.id.startsWith('pad:')) {
        const rest = o.id.slice(4);
        const idx = rest.lastIndexOf(':');
        const ref = `${rest.slice(0, idx)}/${rest.slice(idx + 1)}`;
        o.netId = padNets.get(ref) ?? null;
      }
    }
    const seen = new Set<string>();
    for (const layer of ['F.Cu', 'B.Cu'] as const) {
      const layerObjs = objs.filter((o) => o.layers.includes(layer));
      for (let i = 0; i < layerObjs.length; i++) {
        for (let j = i + 1; j < layerObjs.length; j++) {
          const a = layerObjs[i];
          const b = layerObjs[j];
          // пады одной компоненты не проверяем относительно друг друга
          if (a.id.startsWith('pad:') && b.id.startsWith('pad:')) {
            const ai = a.id.indexOf(':', 4);
            const bi = b.id.indexOf(':', 4);
            if (a.id.slice(4, ai) === b.id.slice(4, bi)) continue;
          }
          // одна и та же цепь — зазор не нормируется
          if (a.netId !== null && a.netId === b.netId) continue;
          const d = primitiveDistance(a.prim, b.prim);
          if (d < DRC_CLEARANCE) {
            const key = [a.id, b.id].sort().join('|') + '@' + layer;
            if (seen.has(key)) continue;
            seen.add(key);
            const ax = a.prim.kind === 'capsule' ? (a.prim.a.x + a.prim.b.x) / 2 : a.prim.kind === 'circle' ? a.prim.x : a.prim.rect.cx;
            const ay = a.prim.kind === 'capsule' ? (a.prim.a.y + a.prim.b.y) / 2 : a.prim.kind === 'circle' ? a.prim.y : a.prim.rect.cy;
            if (!push({
              type: 'clearance',
              severity: 'error',
              message: `Зазор ${toMm(Math.max(0, d)).toFixed(3)} mm (< 6 mil): ${a.label} ↔ ${b.label} [${layer}]`,
              x: Math.round(ax),
              y: Math.round(ay),
              objectIds: [a.id.replace(/^track:/, '').replace(/^pad:/, '').replace(/^via:/, ''), b.id.replace(/^track:/, '').replace(/^pad:/, '').replace(/^via:/, '')],
            })) return finish(out);
          }
        }
      }
    }
  }

  /* ---------- DRC-2: минимальная ширина дорожки 6 mil ---------- */
  for (const t of project.tracks) {
    if (t.width < DRC_MIN_TRACK_WIDTH) {
      const mid = t.points[Math.floor(t.points.length / 2)] ?? t.points[0];
      if (!push({
        type: 'min-width',
        severity: 'error',
        message: `Ширина дорожки ${(t.width / 25_400).toFixed(1)} mil < 6 mil`,
        x: mid?.x ?? 0,
        y: mid?.y ?? 0,
        objectIds: [t.id],
      })) return finish(out);
    }
  }

  /* ---------- DRC-3: неразведённые / разорванные цепи ---------- */
  {
    for (const net of project.nets) {
      const padNodes = net.members
        .map((ref) => ({ ref, r: resolvePadRef(project, ref) }))
        .filter((e) => e.r !== null)
        .map((e) => ({ ref: e.ref, pos: e.r!.pos, prim: padPrimitive(e.r!.comp, e.r!.pad), layer: e.r!.pad.layer === 'through' ? ['F.Cu', 'B.Cu'] as CopperLayer[] : [e.r!.comp.layer] }));
      if (padNodes.length < 2) continue;

      const netTracks = project.tracks.filter((t) => t.netId === net.id);
      const netVias = project.vias.filter((v) => v.netId === net.id);

      // узлы union-find: площадки, via, сегменты дорожек
      interface Node { id: number; prim: Primitive; layer: CopperLayer[] | null; padIdx: number } // padIdx >= 0 только для площадок
      const nodes: Node[] = [];
      padNodes.forEach((p, i) => nodes.push({ id: nodes.length, prim: p.prim, layer: p.layer, padIdx: i }));
      netVias.forEach((v) => nodes.push({ id: nodes.length, prim: { kind: 'circle', x: v.x, y: v.y, r: v.diameter / 2 }, layer: ['F.Cu', 'B.Cu'], padIdx: -1 }));
      netTracks.forEach((t) => {
        for (let i = 0; i < t.points.length - 1; i++) {
          nodes.push({
            id: nodes.length,
            prim: { kind: 'capsule', a: t.points[i], b: t.points[i + 1], r: t.width / 2 },
            layer: [t.layer],
            padIdx: -1,
          });
        }
      });

      const parent = nodes.map((_, i) => i);
      const find = (i: number): number => {
        while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
        return i;
      };
      const union = (i: number, j: number) => { const ri = find(i), rj = find(j); if (ri !== rj) parent[ri] = rj; };

      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const A = nodes[i], B = nodes[j];
          if (A.layer && B.layer && !A.layer.some((l) => B.layer!.includes(l))) continue; // разные слои
          if (primitiveDistance(A.prim, B.prim) <= TOUCH_EPS) union(i, j);
        }
      }

      const islandOf = new Map<number, number>();
      const islands: number[][] = []; // список индексов padNodes по островам
      padNodes.forEach((_, i) => {
        const root = find(i);
        if (!islandOf.has(root)) {
          islandOf.set(root, islands.length);
          islands.push([]);
        }
        islands[islandOf.get(root)!].push(i);
      });

      if (islands.length > 1) {
        islands.sort((a, b) => b.length - a.length);
        const orphanIdx = islands.slice(1).flat();
        const refs = orphanIdx.map((i) => padNodes[i].ref);
        const pretty = (r: string) => {
          const [c, p] = r.split('/');
          const comp = project.components.find((cc) => cc.id === c);
          return `${comp?.reference ?? c}.${p}`;
        };
        const pos = padNodes[orphanIdx[0]].pos;
        if (!push({
          type: 'unrouted',
          severity: 'error',
          message: `Цепь «${net.name}»: не разведено соединение ${refs.slice(0, 2).map(pretty).join(' ↔ ')}${refs.length > 2 ? ` и ещё ${refs.length - 2}` : ''} (островов: ${islands.length})`,
          x: pos.x,
          y: pos.y,
          objectIds: orphanIdx.map((i) => padNodes[i].ref),
        })) return finish(out);
      }
    }
  }

  /* ---------- DRC-4: висячие концы дорожек (предупреждение) ---------- */
  {
    interface NetObj { prim: Primitive; parentId: string }
    const objectsByNet = new Map<string, NetObj[]>();
    const collect = (netId: string, prim: Primitive, parentId: string) => {
      const arr = objectsByNet.get(netId) ?? [];
      arr.push({ prim, parentId });
      objectsByNet.set(netId, arr);
    };
    for (const t of project.tracks) {
      if (!t.netId) continue;
      for (let i = 0; i < t.points.length - 1; i++) {
        collect(t.netId, { kind: 'capsule', a: t.points[i], b: t.points[i + 1], r: t.width / 2 }, `track:${t.id}`);
      }
    }
    for (const v of project.vias) {
      if (v.netId) collect(v.netId, { kind: 'circle', x: v.x, y: v.y, r: v.diameter / 2 }, `via:${v.id}`);
    }
    for (const c of project.components) {
      const fp = getFootprint(c.footprintId);
      for (const pad of fp.pads) {
        const ref = padRef(c.id, pad.name);
        const nid = project.nets.find((n) => n.members.includes(ref))?.id;
        if (nid) collect(nid, padPrimitive(c, pad), `pad:${c.id}:${pad.name}`);
      }
    }

    let danglingCount = 0;
    for (const t of project.tracks) {
      if (danglingCount >= 20) break;
      if (!t.netId) continue;
      const others = (objectsByNet.get(t.netId) ?? []).filter((o) => o.parentId !== `track:${t.id}`);
      for (const endIdx of [0, t.points.length - 1]) {
        const p = t.points[endIdx];
        const probe: Primitive = { kind: 'circle', x: p.x, y: p.y, r: 0 };
        const connected = others.some((o) => primitiveDistance(o.prim, probe) <= TOUCH_EPS);
        if (connected) continue;
        // T-стык с НЕконцевой вершиной той же дорожки — допустимо
        const selfTJunction = t.points.some((q, i) => {
          if (i === endIdx) return false;
          return Math.hypot(q.x - p.x, q.y - p.y) <= TOUCH_EPS;
        });
        if (selfTJunction) continue;
        if (!push({
          type: 'dangling',
          severity: 'warning',
          message: `Дорожка цепи «${netName(t.netId)}» заканчивается в пустоте`,
          x: p.x,
          y: p.y,
          objectIds: [t.id],
        })) return finish(out);
        danglingCount++;
      }
    }
  }

  /* ---------- DRC-5: пересечение courtyard (предупреждение) ---------- */
  {
    for (let i = 0; i < project.components.length; i++) {
      for (let j = i + 1; j < project.components.length; j++) {
        const A = project.components[i];
        const B = project.components[j];
        if (A.layer !== B.layer) continue;
        if (rotatedRectsOverlap(courtyardWorld(A), courtyardWorld(B))) {
          if (!push({
            type: 'courtyard',
            severity: 'warning',
            message: `Courtyard компонентов ${A.reference} и ${B.reference} пересекаются`,
            x: Math.round((A.x + B.x) / 2),
            y: Math.round((A.y + B.y) / 2),
            objectIds: [A.id, B.id],
          })) return finish(out);
        }
      }
    }
  }

  /* ---------- DRC-6: элементы за контуром платы (предупреждение) ---------- */
  {
    const hw = project.boardWidth / 2;
    const hh = project.boardHeight / 2;
    for (const comp of project.components) {
      const fp = getFootprint(comp.footprintId);
      for (const pad of fp.pads) {
        const r = resolvePadRef(project, padRef(comp.id, pad.name));
        if (!r) continue;
        if (Math.abs(r.pos.x) > hw || Math.abs(r.pos.y) > hh) {
          if (!push({
            type: 'edge',
            severity: 'warning',
            message: `Площадка ${comp.reference}.${pad.name} выходит за контур платы`,
            x: r.pos.x,
            y: r.pos.y,
            objectIds: [comp.id],
          })) return finish(out);
        }
      }
    }
  }

  return finish(out);
}

function finish(out: DrcViolation[]): DrcViolation[] {
  // ошибки первыми, затем предупреждения; стабильная сортировка по типу
  return [...out].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
}
