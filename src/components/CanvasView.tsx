import { useEffect, useRef } from 'react';
import { useBoardStore } from '../store/boardStore';
import { getFootprint } from '../lib/library';
import { mstPairs, pointToSegmentDistance, pointInRotatedRect } from '../lib/geometry';
import {
  padAbsPosition, padEffectiveSize, courtyardWorld, silkLineWorld, silkCircleWorld, resolvePadRef,
} from '../lib/footprintGeom';
import type { Nm, Pt, PlacedComponent } from '../types';

const COLORS = {
  bg: '#0B0F17',
  board: '#111A22',
  boardEdge: '#FACC15',
  fCu: '#EF4444',
  bCu: '#3B82F6',
  fCuDim: 'rgba(239,68,68,0.45)',
  bCuDim: 'rgba(59,130,246,0.45)',
  silk: '#E8EAED',
  via: '#FB923C',
  viaHole: '#05070B',
  rat: 'rgba(226,232,240,0.5)',
  select: '#FDE047',
  grid: 'rgba(148,163,184,0.28)',
  gridMajor: 'rgba(148,163,184,0.55)',
  origin: 'rgba(250,204,21,0.5)',
  drc: '#F87171',
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const RULER = 22; // толщина координатной линейки, px

export default function CanvasView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ cx: 0, cy: 0, zoom: 11 }); // zoom: px на mm
  const spaceRef = useRef(false);
  const panRef = useRef<{ lastX: number; lastY: number; moved: boolean } | null>(null);
  const dragRef = useRef<{ id: string; dx: Nm; dy: Nm } | null>(null);
  const pulseStartRef = useRef<number | null>(null);
  const lastPulseNonceRef = useRef(0);
  const rafRef = useRef<number>(0);
  const rulerTopRef = useRef<HTMLCanvasElement>(null);
  const rulerLeftRef = useRef<HTMLCanvasElement>(null);

  const routing = useBoardStore((s) => s.routing);
  const pendingFootprint = useBoardStore((s) => s.pendingFootprint);
  const movingId = useBoardStore((s) => s.movingId);
  const drcCount = useBoardStore((s) => s.drcResults.length);
  const isEmpty = useBoardStore((s) => s.components.length === 0 && s.tracks.length === 0 && s.vias.length === 0);

  /* ================= рендер ================= */
  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const st = useBoardStore.getState();
    const { cx, cy, zoom } = viewRef.current;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const w2s = (p: Pt) => ({
      x: ((p.x - cx) / 1e6) * zoom + w / 2,
      y: ((p.y - cy) / 1e6) * zoom + h / 2,
    });
    const nmToPx = (v: Nm) => (v / 1e6) * zoom;
    const visWorld = {
      left: cx - (w / 2 / zoom) * 1e6,
      right: cx + (w / 2 / zoom) * 1e6,
      top: cy - (h / 2 / zoom) * 1e6,
      bottom: cy + (h / 2 / zoom) * 1e6,
    };

    // фон
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);

    // плата (субстрат)
    const hw = st.boardWidth / 2;
    const hh = st.boardHeight / 2;
    const tl = w2s({ x: -hw, y: -hh });
    const br = w2s({ x: hw, y: hh });
    ctx.fillStyle = COLORS.board;
    ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

    // сетка (точки, адаптивный шаг)
    {
      let step = st.gridStep;
      while ((step / 1e6) * zoom < 6) step *= 5;
      const x0 = Math.floor(visWorld.left / step) * step;
      const y0 = Math.floor(visWorld.top / step) * step;
      for (let x = x0; x <= visWorld.right; x += step) {
        for (let y = y0; y <= visWorld.bottom; y += step) {
          const major = Math.round(x) % 1_000_000 === 0 && Math.round(y) % 1_000_000 === 0;
          const s = w2s({ x, y });
          ctx.fillStyle = major ? COLORS.gridMajor : COLORS.grid;
          const sz = major ? 2.4 : 1.4;
          ctx.fillRect(s.x - sz / 2, s.y - sz / 2, sz, sz);
        }
      }
      // перекрестие начала координат
      const o = w2s({ x: 0, y: 0 });
      ctx.strokeStyle = COLORS.origin;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(o.x - 12, o.y); ctx.lineTo(o.x + 12, o.y);
      ctx.moveTo(o.x, o.y - 12); ctx.lineTo(o.x, o.y + 12);
      ctx.stroke();
    }

    const vis = st.layerVisibility;
    const alphaFor = (layer: 'F.Cu' | 'B.Cu') => (st.activeLayer === layer ? 1 : 0.55);

    const drawPad = (comp: PlacedComponent, padName: string, color: string) => {
      const fp = getFootprint(comp.footprintId);
      const pad = fp.pads.find((p) => p.name === padName);
      if (!pad) return;
      const pos = w2s(padAbsPosition(comp, pad));
      const { w: pw, h: ph } = padEffectiveSize(pad, comp.rotation);
      const pwPx = nmToPx(pw);
      const phPx = nmToPx(ph);
      ctx.fillStyle = color;
      if (pad.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, pwPx / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        const r = pad.shape === 'roundrect' ? Math.min(pwPx, phPx) * 0.25 : Math.min(2, pwPx / 4);
        ctx.roundRect(pos.x - pwPx / 2, pos.y - phPx / 2, pwPx, phPx, r);
        ctx.fill();
      }
      // отверстие THT
      if (pad.drill) {
        ctx.fillStyle = COLORS.viaHole;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, nmToPx(pad.drill) / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#2A3441';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    };

    const drawTrack = (t: { layer: 'F.Cu' | 'B.Cu'; width: Nm; points: Pt[]; id: string }, color: string) => {
      if (t.points.length < 2) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, nmToPx(t.width));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      t.points.forEach((p, i) => {
        const s = w2s(p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.stroke();
    };

    const drawCopper = (layer: 'F.Cu' | 'B.Cu') => {
      if (!vis[layer]) return;
      const base = layer === 'F.Cu' ? COLORS.fCu : COLORS.bCu;
      ctx.globalAlpha = alphaFor(layer);
      // дорожки
      for (const t of st.tracks) {
        if (t.layer !== layer) continue;
        const isSel = st.selection?.kind === 'track' && st.selection.id === t.id;
        if (isSel) {
          ctx.save();
          ctx.shadowColor = COLORS.select;
          ctx.shadowBlur = 12;
          drawTrack(t, COLORS.select);
          ctx.restore();
          ctx.globalAlpha = alphaFor(layer);
        }
        drawTrack(t, base);
      }
      // площадки SMD (этого слоя) и сквозные (оба слоя)
      for (const comp of st.components) {
        const fp = getFootprint(comp.footprintId);
        for (const pad of fp.pads) {
          const through = pad.layer === 'through';
          if (!through && comp.layer !== layer) continue;
          drawPad(comp, pad.name, base);
        }
      }
      ctx.globalAlpha = 1;
    };

    drawCopper('B.Cu');
    drawCopper('F.Cu');

    // переходные отверстия (обе стороны)
    if (vis['F.Cu'] || vis['B.Cu']) {
      for (const via of st.vias) {
        const p = w2s(via);
        const r = Math.max(2, nmToPx(via.diameter) / 2);
        const isSel = st.selection?.kind === 'via' && st.selection.id === via.id;
        ctx.fillStyle = COLORS.via;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = COLORS.viaHole;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.2, nmToPx(via.drill) / 2), 0, Math.PI * 2);
        ctx.fill();
        if (isSel) {
          ctx.strokeStyle = COLORS.select;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // контур платы (Edge.Cuts)
    if (vis['Edge.Cuts']) {
      ctx.strokeStyle = COLORS.boardEdge;
      ctx.lineWidth = 2;
      ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      // риски по углам
      const m = 6;
      ctx.beginPath();
      const corners: [number, number, number, number][] = [
        [tl.x, tl.y, 1, 1], [br.x, tl.y, -1, 1], [tl.x, br.y, 1, -1], [br.x, br.y, -1, -1],
      ];
      for (const [x, y, sx, sy] of corners) {
        ctx.moveTo(x + sx * 2, y + sy * m); ctx.lineTo(x + sx * 2, y + sy * 2); ctx.lineTo(x + sx * m, y + sy * 2);
      }
      ctx.stroke();
    }

    // шелкография + позиционные обозначения
    if (vis['F.Silkscreen']) {
      ctx.strokeStyle = COLORS.silk;
      ctx.fillStyle = COLORS.silk;
      for (const comp of st.components) {
        const fp = getFootprint(comp.footprintId);
        for (const s of fp.silk) {
          const lw = silkLineWorld(comp, s);
          const a = w2s(lw.a);
          const b = w2s(lw.b);
          ctx.lineWidth = Math.max(1, nmToPx(lw.width));
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        for (const s of fp.silkCircles) {
          const sc = silkCircleWorld(comp, s);
          const c = w2s(sc.c);
          ctx.lineWidth = Math.max(1, nmToPx(sc.width));
          ctx.beginPath();
          ctx.arc(c.x, c.y, nmToPx(sc.r), 0, Math.PI * 2);
          ctx.stroke();
        }
        // референс (REFDES)
        const refPx = nmToPx(1_200_000);
        if (refPx >= 7) {
          const p = w2s(comp);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate((comp.rotation * Math.PI) / 180);
          ctx.font = `600 ${clamp(refPx, 7, 40)}px ui-monospace, monospace`;
          ctx.textAlign = 'center';
          ctx.fillText(comp.reference, 0, -nmToPx(fp.courtyard.h / 2) - 3);
          ctx.restore();
        }
      }
    }

    // ratsnest (воздушные связи)
    if (st.showRatsnest) {
      ctx.save();
      ctx.strokeStyle = COLORS.rat;
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      for (const net of st.nets) {
        if (net.members.length < 2) continue;
        const pts = net.members
          .map((ref) => resolvePadRef(st, ref)?.pos ?? null)
          .filter((p): p is Pt => p !== null);
        if (pts.length < 2) continue;
        for (const [i, j] of mstPairs(pts)) {
          // не рисуем MST-ребро, если оно физически соединено дорожкой
          const a = w2s(pts[i]);
          const b = w2s(pts[j]);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // выбор компонента — рамка courtyard
    if (st.selection?.kind === 'component') {
      const comp = st.components.find((c) => c.id === st.selection!.id);
      if (comp) {
        const cr = courtyardWorld(comp);
        const c = w2s({ x: cr.cx, y: cr.cy });
        ctx.strokeStyle = COLORS.select;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(c.x - nmToPx(cr.w) / 2, c.y - nmToPx(cr.h) / 2, nmToPx(cr.w), nmToPx(cr.h));
        ctx.setLineDash([]);
      }
    }

    // ===== превью трассировки =====
    const cursor = st.cursor;
    if (routing) {
      // зафиксированные сегменты
      for (const seg of routing.segments) {
        drawTrack({ layer: seg.layer, width: routing.width, points: seg.points, id: 'preview' },
          seg.layer === 'F.Cu' ? 'rgba(239,68,68,0.8)' : 'rgba(59,130,246,0.8)');
      }
      // via-превью
      for (const p of routing.viaPoints) {
        const s = w2s(p);
        ctx.strokeStyle = COLORS.via;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, Math.max(3, nmToPx(500_000)), 0, Math.PI * 2);
        ctx.stroke();
      }
      // текущий сегмент + резиновая линия к курсору
      const pts = [...routing.currentPoints];
      const lastClick = pts[pts.length - 1];
      const rubber = cursor && (!lastClick || lastClick.x !== cursor.x || lastClick.y !== cursor.y)
        ? [...pts, cursor]
        : pts;
      ctx.globalAlpha = 0.9;
      drawTrack({ layer: routing.layer, width: routing.width, points: rubber, id: 'preview-cur' },
        routing.layer === 'F.Cu' ? COLORS.fCu : COLORS.bCu);
      ctx.globalAlpha = 1;
      // вершины
      ctx.fillStyle = COLORS.select;
      for (const p of pts) {
        const s = w2s(p);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ===== «привидение» размещаемого компонента =====
    if (pendingFootprint && cursor) {
      const fp = getFootprint(pendingFootprint);
      const ghost: PlacedComponent = {
        id: '__ghost__', footprintId: pendingFootprint, reference: '?',
        value: fp.value, x: cursor.x, y: cursor.y,
        rotation: useBoardStore.getState().pendingRotation, layer: 'F.Cu',
      };
      ctx.save();
      ctx.globalAlpha = 0.6;
      for (const pad of fp.pads) drawPad(ghost, pad.name, COLORS.fCu);
      // courtyard призрака
      const cr = courtyardWorld(ghost);
      const c = w2s({ x: cr.cx, y: cr.cy });
      ctx.strokeStyle = COLORS.select;
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(c.x - nmToPx(cr.w) / 2, c.y - nmToPx(cr.h) / 2, nmToPx(cr.w), nmToPx(cr.h));
      ctx.restore();
    }

    // ===== маркеры DRC =====
    if (st.drcResults.length > 0) {
      for (const v of st.drcResults) {
        const p = w2s(v);
        ctx.strokeStyle = COLORS.drc;
        ctx.lineWidth = 2;
        ctx.fillStyle = 'rgba(248,113,113,0.15)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = COLORS.drc;
        ctx.font = 'bold 8px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', p.x, p.y + 0.5);
      }
    }

    // ===== импульс «перейти к проблеме» =====
    if (st.focusTarget && pulseStartRef.current !== null) {
      const t = clamp((performance.now() - pulseStartRef.current) / 900, 0, 1);
      const p = w2s(st.focusTarget);
      ctx.strokeStyle = `rgba(253,224,71,${1 - t})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10 + t * 34, 0, Math.PI * 2);
      ctx.stroke();
    }

    // перекрестие курсора
    if (cursor) {
      const p = w2s(cursor);
      ctx.strokeStyle = 'rgba(226,232,240,0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, p.y); ctx.lineTo(w, p.y);
      ctx.moveTo(p.x, 0); ctx.lineTo(p.x, h);
      ctx.stroke();
    }

    drawRulers();
  };

  const drawRef = useRef(draw);
  drawRef.current = draw;
  const scheduleDraw = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => drawRef.current());
  };

  const screenToWorld = (sx: number, sy: number): Pt => {
    const canvas = canvasRef.current!;
    const { cx, cy, zoom } = viewRef.current;
    return {
      x: ((sx - canvas.clientWidth / 2) / zoom) * 1e6 + cx,
      y: ((sy - canvas.clientHeight / 2) / zoom) * 1e6 + cy,
    };
  };

  /** Снап: сетка + магнит к площадкам */
  const snapWorld = (raw: Pt): { snapped: Pt; padHit: { componentId: string; padName: string; pos: Pt } | null } => {
    const st = useBoardStore.getState();
    const zoom = viewRef.current.zoom;
    // 1) магнит к площадке (в пределах ~7 px)
    let best: { d: number; componentId: string; padName: string; pos: Pt } | null = null;
    for (const comp of st.components) {
      const fp = getFootprint(comp.footprintId);
      for (const pad of fp.pads) {
        const pos = padAbsPosition(comp, pad);
        const dx = pos.x - raw.x;
        const dy = pos.y - raw.y;
        const dPx = Math.hypot((dx / 1e6) * zoom, (dy / 1e6) * zoom);
        if (dPx < 8 && (!best || dPx < best.d)) {
          best = { d: dPx, componentId: comp.id, padName: pad.name, pos };
        }
      }
    }
    if (best) return { snapped: best.pos, padHit: best };
    // 2) сетка
    if (st.snapEnabled) {
      const g = st.gridStep;
      return { snapped: { x: Math.round(raw.x / g) * g, y: Math.round(raw.y / g) * g }, padHit: null };
    }
    return { snapped: raw, padHit: null };
  };

  const hitComponent = (raw: Pt): PlacedComponent | null => {
    const st = useBoardStore.getState();
    for (let i = st.components.length - 1; i >= 0; i--) {
      const comp = st.components[i];
      if (pointInRotatedRect(raw, courtyardWorld(comp), 150_000)) return comp;
    }
    return null;
  };

  const distToPolyline = (p: Pt, pts: Pt[]) => {
    let best = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      best = Math.min(best, pointToSegmentDistance(p, pts[i], pts[i + 1]));
    }
    return best;
  };

  const hitTrack = (raw: Pt) => {
    const st = useBoardStore.getState();
    const zoom = viewRef.current.zoom;
    let bestId: string | null = null;
    let bestD = Infinity;
    for (const t of st.tracks) {
      const tolPx = Math.max(((t.width / 2) / 1e6) * zoom, 6);
      const tolNm = (tolPx / zoom) * 1e6;
      const d = distToPolyline(raw, t.points);
      if (d <= tolNm && d < bestD) {
        bestD = d;
        bestId = t.id;
      }
    }
    return bestId;
  };

  const hitVia = (raw: Pt) => {
    const st = useBoardStore.getState();
    const zoom = viewRef.current.zoom;
    let bestId: string | null = null;
    let bestD = Infinity;
    for (const v of st.vias) {
      const dPx = Math.hypot(((v.x - raw.x) / 1e6) * zoom, ((v.y - raw.y) / 1e6) * zoom);
      const tolPx = Math.max(((v.diameter / 2) / 1e6) * zoom, 6);
      if (dPx <= tolPx && dPx < bestD) {
        bestD = dPx;
        bestId = v.id;
      }
    }
    return bestId;
  };

  /* ================= координатные линейки ================= */
  const drawRulers = () => {
    const top = rulerTopRef.current;
    const left = rulerLeftRef.current;
    if (!top || !left) return;
    const st = useBoardStore.getState();
    const { cx, cy, zoom } = viewRef.current;
    const dpr = window.devicePixelRatio || 1;
    const w = top.clientWidth;
    const h = left.clientHeight;
    if (w <= 0 || h <= 0) return;
    if (top.width !== Math.floor(w * dpr)) top.width = Math.floor(w * dpr);
    if (top.height !== Math.floor(RULER * dpr)) top.height = Math.floor(RULER * dpr);
    if (left.height !== Math.floor(h * dpr)) left.height = Math.floor(h * dpr);
    if (left.width !== Math.floor(RULER * dpr)) left.width = Math.floor(RULER * dpr);

    const MM = 1e6;
    // крупный шаг в мм: не мельче ~70 px между подписями
    const pickMajor = () => {
      const target = 70 / zoom;
      for (const s of [0.5, 1, 2, 5, 10, 20, 50, 100, 200]) if (s >= target) return s;
      return 500;
    };
    const majorMm = pickMajor();
    const major = Math.round(majorMm * MM);
    const minor = Math.round(major / 5);
    const fmt = (v: number) => {
      const r = Math.round(v * 10) / 10;
      return Math.abs(r) < 1e-9 ? '0' : Number.isInteger(r) ? String(r) : r.toFixed(1);
    };

    // ---- верхняя (X) ----
    const ct = top.getContext('2d');
    if (ct) {
      ct.setTransform(dpr, 0, 0, dpr, 0, 0);
      ct.fillStyle = '#0E141D';
      ct.fillRect(0, 0, w, RULER);
      ct.strokeStyle = '#1F2A38';
      ct.beginPath(); ct.moveTo(0, RULER - 0.5); ct.lineTo(w, RULER - 0.5); ct.stroke();
      const x0 = Math.floor((cx - (w / 2 / zoom) * MM) / minor) * minor;
      ct.font = '600 9px Inter, system-ui, sans-serif';
      for (let x = x0; ; x += minor) {
        const sx = ((x - cx) / MM) * zoom + w / 2;
        if (sx > w + 1) break;
        if (sx < -1) continue;
        const isMajor = x % major === 0;
        ct.strokeStyle = isMajor ? '#5B6B7E' : '#33414F';
        ct.lineWidth = 1;
        ct.beginPath();
        ct.moveTo(sx, isMajor ? RULER - 11 : RULER - 6);
        ct.lineTo(sx, RULER);
        ct.stroke();
        if (isMajor) {
          ct.fillStyle = '#8FA3B8';
          ct.textAlign = 'center';
          ct.textBaseline = 'middle';
          ct.fillText(fmt(x / MM), sx, 8);
        }
      }
      // маркер курсора
      if (st.cursor) {
        const sx = ((st.cursor.x - cx) / MM) * zoom + w / 2;
        if (sx >= 0 && sx <= w) {
          ct.strokeStyle = '#FDE047';
          ct.beginPath(); ct.moveTo(sx, 0); ct.lineTo(sx, RULER); ct.stroke();
        }
      }
    }

    // ---- левая (Y) ----
    const cl = left.getContext('2d');
    if (cl) {
      cl.setTransform(dpr, 0, 0, dpr, 0, 0);
      cl.fillStyle = '#0E141D';
      cl.fillRect(0, 0, RULER, h);
      cl.strokeStyle = '#1F2A38';
      cl.beginPath(); cl.moveTo(RULER - 0.5, 0); cl.lineTo(RULER - 0.5, h); cl.stroke();
      const y0 = Math.floor((cy - (h / 2 / zoom) * MM) / minor) * minor;
      cl.font = '600 9px Inter, system-ui, sans-serif';
      for (let y = y0; ; y += minor) {
        const sy = ((y - cy) / MM) * zoom + h / 2;
        if (sy > h + 1) break;
        if (sy < -1) continue;
        const isMajor = y % major === 0;
        cl.strokeStyle = isMajor ? '#5B6B7E' : '#33414F';
        cl.lineWidth = 1;
        cl.beginPath();
        cl.moveTo(isMajor ? RULER - 11 : RULER - 6, sy);
        cl.lineTo(RULER, sy);
        cl.stroke();
        if (isMajor) {
          cl.save();
          cl.translate(8, sy);
          cl.rotate(-Math.PI / 2);
          cl.fillStyle = '#8FA3B8';
          cl.textAlign = 'center';
          cl.textBaseline = 'middle';
          cl.fillText(fmt(y / MM), 0, 0);
          cl.restore();
        }
      }
      if (st.cursor) {
        const sy = ((st.cursor.y - cy) / MM) * zoom + h / 2;
        if (sy >= 0 && sy <= h) {
          cl.strokeStyle = '#FDE047';
          cl.beginPath(); cl.moveTo(0, sy); cl.lineTo(RULER, sy); cl.stroke();
        }
      }
    }
  };

  /* ================= события ================= */

  useEffect(() => {
    const canvas = canvasRef.current!;
    const container = containerRef.current!;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(container.clientWidth * dpr);
      canvas.height = Math.floor(container.clientHeight * dpr);
      scheduleDraw();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    const unsubscribe = useBoardStore.subscribe(() => {
      // импульс «перейти к проблеме»
      const f = useBoardStore.getState().focusTarget;
      if (f && f.nonce !== lastPulseNonceRef.current && pulseStartRef.current === null) {
        lastPulseNonceRef.current = f.nonce;
        pulseStartRef.current = performance.now();
        const tick = () => {
          const elapsed = performance.now() - (pulseStartRef.current ?? 0);
          drawRef.current();
          if (elapsed < 950) requestAnimationFrame(tick);
          else pulseStartRef.current = null;
        };
        tick();
        return;
      }
      scheduleDraw();
    });

    // ----- wheel zoom (non-passive) -----
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const canvas = canvasRef.current!;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0012);
      const view = viewRef.current;
      const before = screenToWorld(sx, sy);
      view.zoom = clamp(view.zoom * factor, 2, 220);
      // удерживаем точку под курсором
      view.cx = before.x - ((sx - canvas.clientWidth / 2) / view.zoom) * 1e6;
      view.cy = before.y - ((sy - canvas.clientHeight / 2) / view.zoom) * 1e6;
      useBoardStore.getState().setZoom(view.zoom);
      scheduleDraw();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });

    // ----- pointer events -----
    const onPointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const raw = screenToWorld(sx, sy);
      const { snapped, padHit } = snapWorld(raw);
      const store = useBoardStore.getState();

      // средняя кнопка / пробел+ЛКМ / правая (с движением) — панорама
      if (e.button === 1 || (e.button === 0 && spaceRef.current) || e.button === 2) {
        panRef.current = { lastX: e.clientX, lastY: e.clientY, moved: false };
        return;
      }
      if (e.button !== 0) return;

      // режим «M» — компонент приклеен к курсору
      if (store.movingId) {
        store.updateDraggedComponent(store.movingId, snapped);
        store.endDrag();
        return;
      }
      // режим размещения компонента
      if (store.pendingFootprint) {
        store.placeFootprintAt(snapped);
        return;
      }
      // активная трассировка — либо площадка (конец), либо точка
      if (store.routing) {
        store.routeClick(snapped, padHit);
        return;
      }
      // клик по площадке — начать трассировку (в обоих инструментах)
      if (padHit) {
        store.startRouteFromPad(padHit.componentId, padHit.padName, padHit.pos);
        return;
      }
      // инструмент «дорожка» по пустому месту — подсказка
      if (store.tool === 'route') {
        store.pushToast('Кликните по контактной площадке для начала трассы', 'info');
        return;
      }
      // выделение / начало перетаскивания компонента
      const comp = hitComponent(raw);
      if (comp) {
        store.select({ kind: 'component', id: comp.id });
        store.beginDrag();
        dragRef.current = { id: comp.id, dx: comp.x - snapped.x, dy: comp.y - snapped.y };
        return;
      }
      const trackId = hitTrack(raw);
      const viaId = hitVia(raw);
      if (trackId || viaId) {
        // выбираем ближайшее из двух попаданий
        store.select(viaId ? { kind: 'via', id: viaId } : { kind: 'track', id: trackId! });
        return;
      }
      store.select(null);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const raw = screenToWorld(sx, sy);
      const { snapped } = snapWorld(raw);
      const store = useBoardStore.getState();

      // панорамирование
      if (panRef.current) {
        const view = viewRef.current;
        const dx = e.clientX - panRef.current.lastX;
        const dy = e.clientY - panRef.current.lastY;
        if (Math.abs(dx) + Math.abs(dy) > 2) panRef.current.moved = true;
        view.cx -= (dx / view.zoom) * 1e6;
        view.cy -= (dy / view.zoom) * 1e6;
        panRef.current.lastX = e.clientX;
        panRef.current.lastY = e.clientY;
        scheduleDraw();
        return;
      }
      // перетаскивание компонента
      if (dragRef.current) {
        const d = dragRef.current;
        store.updateDraggedComponent(d.id, { x: snapped.x + d.dx, y: snapped.y + d.dy });
        return;
      }
      // режим «M»
      if (store.movingId) {
        store.updateDraggedComponent(store.movingId, snapped);
        return;
      }
      store.setCursor(snapped);
      scheduleDraw();
    };

    const onPointerUp = (e: PointerEvent) => {
      const store = useBoardStore.getState();
      // правый клик без движения — отмена трассы / снятие выделения
      if (e.button === 2 && panRef.current && !panRef.current.moved) {
        if (store.routing) store.routeCancel();
        else if (store.pendingFootprint) store.setPendingFootprint(null);
        else store.select(null);
      }
      panRef.current = null;
      if (dragRef.current) {
        store.endDrag();
        dragRef.current = null;
      }
    };

    const onPointerLeave = () => {
      useBoardStore.getState().setCursor(null);
      scheduleDraw();
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const footprintId = e.dataTransfer?.getData('application/x-trace-footprint');
      if (!footprintId) return;
      const rect = canvas.getBoundingClientRect();
      const raw = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const { snapped } = snapWorld(raw);
      const store = useBoardStore.getState();
      store.setPendingFootprint(footprintId);
      store.placeFootprintAt(snapped);
      store.setPendingFootprint(null);
    };
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('drop', onDrop);
    canvas.addEventListener('dragover', onDragOver);

    // ----- keyboard -----
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const store = useBoardStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      const code = e.code;

      if (mod && (code === 'KeyZ' || code === 'KeyY')) {
        e.preventDefault();
        if (code === 'KeyY' || e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && code === 'KeyS') {
        e.preventDefault();
        downloadProjectJson();
        return;
      }
      if (code === 'Space') {
        spaceRef.current = true;
        e.preventDefault();
        return;
      }
      switch (code) {
        case 'KeyR':
          e.preventDefault();
          store.rotateSelected();
          return;
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          if (store.routing) store.routeBackspace();
          else store.deleteSelected();
          return;
        case 'Escape': {
          e.preventDefault();
          if (store.routing) store.routeCancel();
          else if (store.movingId) store.cancelDrag();
          else if (store.pendingFootprint) store.setPendingFootprint(null);
          else store.select(null);
          return;
        }
        case 'KeyU':
          e.preventDefault();
          if (e.shiftKey) store.redo();
          else store.undo();
          return;
        case 'KeyM':
          e.preventDefault();
          store.beginMoveSelected();
          return;
        case 'KeyX':
          e.preventDefault();
          store.setTool(store.tool === 'route' ? 'select' : 'route');
          return;
        case 'KeyV':
          e.preventDefault();
          store.setTool('select');
          return;
        case 'KeyL':
          e.preventDefault();
          store.toggleRouteLayer();
          return;
        case 'KeyF':
          e.preventDefault();
          store.dispatchViewCommand('fit');
          return;
        case 'KeyG':
          e.preventDefault();
          store.cycleGridStep();
          return;
        default:
          if (e.key === '*') {
            e.preventDefault();
            store.toggleRouteLayer();
          }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      ro.disconnect();
      unsubscribe();
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('drop', onDrop);
      canvas.removeEventListener('dragover', onDragOver);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ----- команды вида (fit / zoom) -----
  const viewCommand = useBoardStore((s) => s.viewCommand);
  useEffect(() => {
    if (!viewCommand) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const view = viewRef.current;
    const st = useBoardStore.getState();
    if (viewCommand.type === 'fit') {
      const mmW = st.boardWidth / 1e6 + 16;
      const mmH = st.boardHeight / 1e6 + 16;
      view.zoom = clamp(Math.min(canvas.clientWidth / mmW, canvas.clientHeight / mmH), 2, 220);
      view.cx = 0;
      view.cy = 0;
    } else if (viewCommand.type === 'zoomIn') {
      view.zoom = clamp(view.zoom * 1.25, 2, 220);
    } else if (viewCommand.type === 'zoomOut') {
      view.zoom = clamp(view.zoom / 1.25, 2, 220);
    }
    useBoardStore.getState().setZoom(view.zoom);
    scheduleDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewCommand]);

  // фит при первом маунте
  useEffect(() => {
    useBoardStore.getState().dispatchViewCommand('fit');
  }, []);

  const hint = routing
    ? 'Клик по площадке — завершить • L / * — слой + via • Backspace — отменить точку • Esc — отмена'
    : movingId
      ? 'Кликните для установки компонента • Esc — отмена'
      : pendingFootprint
        ? 'Кликните на холсте для размещения • R — повернуть • Esc — отмена'
        : null;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-[#0B0F17]">
      <canvas ref={canvasRef} className="block h-full w-full touch-none" style={{ cursor: 'crosshair' }} />
      {/* координатные линейки (P0-1) */}
      <canvas ref={rulerTopRef} className="pointer-events-none absolute left-[22px] right-0 top-0 h-[22px]" style={{ width: 'calc(100% - 22px)' }} />
      <canvas ref={rulerLeftRef} className="pointer-events-none absolute bottom-0 left-0 top-[22px] w-[22px]" style={{ height: 'calc(100% - 22px)' }} />
      <div className="pointer-events-none absolute left-0 top-0 z-10 flex h-[22px] w-[22px] select-none items-center justify-center border-b border-r border-[#1F2A38] bg-[#0E141D] text-[8px] font-bold tracking-wide text-slate-500">mm</div>
      {/* подсказка режима */}
      {hint && (
        <div className="pointer-events-none absolute left-3 top-3 max-w-md rounded-md border border-slate-700/80 bg-slate-900/85 px-3 py-1.5 text-[11px] leading-snug text-slate-200 shadow-lg backdrop-blur-sm">
          {hint}
        </div>
      )}
      {/* пустое состояние */}
      {isEmpty && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="pointer-events-auto flex max-w-sm flex-col items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-6 text-center shadow-2xl backdrop-blur-sm">
            <div className="text-base font-bold text-slate-100">Пустая плата 80 × 60 мм</div>
            <p className="text-[11px] leading-snug text-slate-400">
              Перетащите компонент из библиотеки слева, кликните по нему в панели или загрузите готовый пример с ошибками для DRC.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => useBoardStore.getState().loadDemoProject()}
                className="rounded-md border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-[11px] font-bold text-amber-300 transition-colors hover:bg-amber-500/25"
              >
                Загрузить демо-плату
              </button>
              <button
                type="button"
                onClick={() => useBoardStore.getState().setPendingFootprint('R0805')}
                className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors hover:bg-slate-700"
              >
                + Резистор 0805
              </button>
            </div>
          </div>
        </div>
      )}
      {/* счётчик DRC */}
      {drcCount > 0 && (
        <div className="pointer-events-none absolute right-3 top-3 rounded-md border border-red-500/50 bg-red-950/70 px-2 py-1 text-[11px] font-medium text-red-300 backdrop-blur-sm">
          ⚠ Проблем DRC: {drcCount}
        </div>
      )}
    </div>
  );
}

/** Скачивание текущего проекта в .json (Ctrl+S) */
function downloadProjectJson() {
  const store = useBoardStore.getState();
  const json = store.exportSnapshotJson();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const name = store.boardName.trim() || 'board';
  a.href = url;
  a.download = `${name.replace(/[^\w\- а-яА-ЯёЁ]+/g, '-')}.trace.json`;
  a.click();
  URL.revokeObjectURL(url);
  store.pushToast('Проект сохранён в .trace.json', 'success');
}

export { downloadProjectJson };
