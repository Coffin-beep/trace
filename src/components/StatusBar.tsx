import { Component, Route, CircleDot, Waypoints, Magnet } from 'lucide-react';
import { useBoardStore } from '../store/boardStore';
import { toMm, GRID_STEPS } from '../lib/units';
import { cn } from '../lib/cn';

export default function StatusBar() {
  const cursor = useBoardStore((s) => s.cursor);
  const gridStep = useBoardStore((s) => s.gridStep);
  const snapEnabled = useBoardStore((s) => s.snapEnabled);
  const zoom = useBoardStore((s) => s.zoom);
  const components = useBoardStore((s) => s.components.length);
  const tracks = useBoardStore((s) => s.tracks.length);
  const vias = useBoardStore((s) => s.vias.length);
  const nets = useBoardStore((s) => s.nets.length);
  const boardWidth = useBoardStore((s) => s.boardWidth);
  const boardHeight = useBoardStore((s) => s.boardHeight);
  const activeLayer = useBoardStore((s) => s.activeLayer);

  const gridLabel = GRID_STEPS.find((g) => g.value === gridStep)?.label ?? `${toMm(gridStep)} мм`;

  return (
    <footer className="flex h-7 shrink-0 select-none items-center justify-between gap-2 border-t border-slate-800 bg-[#0D1117] px-2 font-mono text-[10px] text-slate-500">
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-flex w-44 items-center gap-1 tabular-nums">
          <span className="text-slate-600">X</span>{cursor ? toMm(cursor.x).toFixed(3) : '—'}
          <span className="text-slate-600">Y</span>{cursor ? toMm(cursor.y).toFixed(3) : '—'}
          <span className="text-slate-700">мм</span>
        </span>
        <span className="hidden sm:inline">Grid {gridLabel}</span>
        {snapEnabled && (
          <span className="hidden items-center gap-1 text-amber-500/80 md:inline-flex">
            <Magnet size={10} /> snap
          </span>
        )}
      </div>

      <div className="hidden min-w-0 items-center gap-3 lg:flex">
        <span className="inline-flex items-center gap-1" title="Компоненты"><Component size={11} className="text-slate-600" />{components}</span>
        <span className="inline-flex items-center gap-1" title="Дорожки"><Route size={11} className="text-slate-600" />{tracks}</span>
        <span className="inline-flex items-center gap-1" title="Переходные отверстия"><CircleDot size={11} className="text-slate-600" />{vias}</span>
        <span className="inline-flex items-center gap-1" title="Цепи"><Waypoints size={11} className="text-slate-600" />{nets}</span>
        <span className="text-slate-700" title="Размер контура (Edge.Cuts)">
          {toMm(boardWidth).toFixed(0)}×{toMm(boardHeight).toFixed(0)} мм
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 font-bold',
            activeLayer === 'F.Cu' ? 'bg-red-500/15 text-red-400' : 'bg-blue-500/15 text-blue-400',
          )}
          title="Активный медный слой (L / *)"
        >
          <span className={cn('h-2 w-2 rounded-full', activeLayer === 'F.Cu' ? 'bg-red-500' : 'bg-blue-500')} />
          {activeLayer}
        </span>
        <span className="tabular-nums" title="Масштаб (px на мм)">{zoom.toFixed(1)} px/мм</span>
        <span className="hidden xl:inline text-slate-700">Trace 1.0</span>
      </div>
    </footer>
  );
}
