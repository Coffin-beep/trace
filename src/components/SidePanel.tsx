import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, Plus, Eye, EyeOff, Circle, CircleDot, Workflow, ShieldCheck, OctagonAlert,
  TriangleAlert, Trash2, X, CheckCircle2, Component, Layers, ListChecks,
} from 'lucide-react';
import { useBoardStore, type SidebarTab } from '../store/boardStore';
import { LIBRARY } from '../lib/library';
import { cn } from '../lib/cn';
import { toMm } from '../lib/units';
import type { FootprintDef } from '../types';

/* ========== миниатюра корпуса (canvas) ========== */
function MiniFootprint({ fp }: { fp: FootprintDef }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // габариты: площадки + шелкография + courtyard
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const eat = (x: number, y: number, r = 0) => {
      minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r);
      minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
    };
    for (const p of fp.pads) eat(p.x / 1e6, p.y / 1e6, Math.max(p.w, p.h) / 2e6);
    for (const s of fp.silk) { eat(s.x1 / 1e6, s.y1 / 1e6); eat(s.x2 / 1e6, s.y2 / 1e6); }
    for (const s of fp.silkCircles) eat(s.cx / 1e6, s.cy / 1e6, (s.r + s.width) / 1e6);
    eat(-fp.courtyard.w / 2e6, -fp.courtyard.h / 2e6);
    eat(fp.courtyard.w / 2e6, fp.courtyard.h / 2e6);
    if (!isFinite(minX)) { minX = -1; minY = -1; maxX = 1; maxY = 1; }

    const pad = 3;
    const scale = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxY - minY));
    const ox = W / 2 - ((minX + maxX) / 2) * scale;
    const oy = H / 2 - ((minY + maxY) / 2) * scale;
    const tx = (x: number) => ox + (x / 1e6) * scale;
    const ty = (y: number) => oy + (y / 1e6) * scale;

    // courtyard
    ctx.strokeStyle = '#3F4B5C';
    ctx.setLineDash([3, 2]);
    ctx.lineWidth = 1;
    ctx.strokeRect(tx(-fp.courtyard.w / 2), ty(-fp.courtyard.h / 2), (fp.courtyard.w / 1e6) * scale, (fp.courtyard.h / 1e6) * scale);
    ctx.setLineDash([]);

    // silk
    ctx.strokeStyle = '#7C8DA6';
    ctx.lineWidth = 1;
    for (const s of fp.silk) {
      ctx.beginPath();
      ctx.moveTo(tx(s.x1), ty(s.y1));
      ctx.lineTo(tx(s.x2), ty(s.y2));
      ctx.stroke();
    }
    for (const s of fp.silkCircles) {
      ctx.beginPath();
      ctx.arc(tx(s.cx), ty(s.cy), (s.r / 1e6) * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    // площадки (золото)
    for (const p of fp.pads) {
      const x = tx(p.x), y = ty(p.y);
      const w = (p.w / 1e6) * scale, h = (p.h / 1e6) * scale;
      ctx.fillStyle = '#E2B33C';
      if (p.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(x, y, w / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(x - w / 2, y - h / 2, w, h);
      }
      if (p.drill) {
        ctx.fillStyle = '#0B0F17';
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1, (p.drill / 2e6) * scale), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [fp]);

  return <canvas ref={ref} width={88} height={52} className="h-[52px] w-[88px] shrink-0" />;
}

/* ========== вкладка «Библиотека» ========== */
function LibraryTab() {
  const [query, setQuery] = useState('');
  const pendingFootprint = useBoardStore((s) => s.pendingFootprint);
  const setPendingFootprint = useBoardStore((s) => s.setPendingFootprint);
  const pushToast = useBoardStore((s) => s.pushToast);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LIBRARY.filter((f) =>
      !q || f.name.toLowerCase().includes(q) || f.id.toLowerCase().includes(q) ||
      f.description.toLowerCase().includes(q) || f.category.toLowerCase().includes(q),
    );
  }, [query]);

  const grouped = useMemo(() => {
    const map = new Map<string, FootprintDef[]>();
    for (const fp of filtered) {
      const arr = map.get(fp.category) ?? [];
      arr.push(fp);
      map.set(fp.category, arr);
    }
    return [...map.entries()];
  }, [filtered]);

  const quickPlace = (fp: FootprintDef) => {
    const s = useBoardStore.getState();
    s.setPendingFootprint(fp.id);
    s.placeFootprintAt({ x: 0, y: 0 });
    s.setPendingFootprint(null);
    pushToast(`${fp.name} добавлен в центр платы`, 'success');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* поиск */}
      <div className="border-b border-slate-800 p-2">
        <div className="relative">
          <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск компонентов…"
            spellCheck={false}
            className="h-7 w-full rounded-md border border-slate-800 bg-slate-900/70 pl-7 pr-2 text-[11px] outline-none transition-colors placeholder:text-slate-600 focus:border-slate-600"
          />
        </div>
        {pendingFootprint && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[10px] leading-tight text-amber-300">
            <span>Размещение: <b>{pendingFootprint}</b>. Кликните на плату, R — поворот, Esc — отмена.</span>
            <button type="button" onClick={() => setPendingFootprint(null)} className="rounded p-0.5 hover:bg-amber-500/20" title="Отмена размещения">
              <X size={12} />
            </button>
          </div>
        )}
      </div>

      {/* список */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {grouped.map(([category, items]) => (
          <div key={category} className="mb-2">
            <div className="sticky top-0 z-10 bg-[#10151D] px-1 pb-1 pt-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">
              {category} · {items.length}
            </div>
            <div className="flex flex-col gap-1">
              {items.map((fp) => {
                const active = pendingFootprint === fp.id;
                return (
                  <div
                    key={fp.id}
                    role="button"
                    tabIndex={0}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-trace-footprint', fp.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => setPendingFootprint(active ? null : fp.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setPendingFootprint(active ? null : fp.id); }}
                    title={`${fp.description}\nКлик — режим размещения, перетащите на плату`}
                    className={cn(
                      'group flex cursor-pointer items-center gap-2 rounded-md border border-transparent p-1.5 transition-colors',
                      'hover:border-slate-700 hover:bg-slate-800/60',
                      active && 'border-amber-500/50 bg-amber-500/10',
                    )}
                  >
                    <MiniFootprint fp={fp} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-semibold leading-tight text-slate-200">{fp.name}</div>
                      <div className="mt-0.5 font-mono text-[9px] text-slate-500">
                        {fp.id} · {fp.pads.length} п. · {toMm(fp.courtyard.w).toFixed(1)}×{toMm(fp.courtyard.h).toFixed(1)} мм
                      </div>
                    </div>
                    <button
                      type="button"
                      title="Добавить в центр платы"
                      onClick={(e) => { e.stopPropagation(); quickPlace(fp); }}
                      className="rounded-md p-1 text-slate-500 opacity-0 transition-all hover:bg-emerald-600/20 hover:text-emerald-300 group-hover:opacity-100"
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {grouped.length === 0 && (
          <div className="px-3 py-6 text-center text-[11px] text-slate-500">Ничего не найдено по запросу «{query}»</div>
        )}
      </div>
      <div className="border-t border-slate-800 px-2 py-1.5 text-[9px] leading-snug text-slate-600">
        {LIBRARY.length} компонентов · кликните для размещения или перетащите на плату
      </div>
    </div>
  );
}

/* ========== вкладка «Слои» ========== */
function LayersTab() {
  const activeLayer = useBoardStore((s) => s.activeLayer);
  const setActiveLayer = useBoardStore((s) => s.setActiveLayer);
  const layerVisibility = useBoardStore((s) => s.layerVisibility);
  const toggleLayerVisibility = useBoardStore((s) => s.toggleLayerVisibility);
  const showRatsnest = useBoardStore((s) => s.showRatsnest);
  const toggleRatsnest = useBoardStore((s) => s.toggleRatsnest);
  const boardWidth = useBoardStore((s) => s.boardWidth);
  const boardHeight = useBoardStore((s) => s.boardHeight);
  const setBoardSize = useBoardStore((s) => s.setBoardSize);

  const [wStr, setWStr] = useState(toMm(boardWidth).toFixed(1));
  const [hStr, setHStr] = useState(toMm(boardHeight).toFixed(1));
  useEffect(() => { setWStr(toMm(boardWidth).toFixed(1)); setHStr(toMm(boardHeight).toFixed(1)); }, [boardWidth, boardHeight]);

  const applySize = () => {
    const w = Number(wStr.replace(',', '.'));
    const h = Number(hStr.replace(',', '.'));
    if (Number.isFinite(w) && Number.isFinite(h) && w >= 10 && h >= 10) setBoardSize(w, h);
    else { setWStr(toMm(boardWidth).toFixed(1)); setHStr(toMm(boardHeight).toFixed(1)); }
  };

  const layerRow = (
    id: 'F.Cu' | 'B.Cu' | 'F.Silkscreen' | 'Edge.Cuts',
    label: string,
    color: string,
    canActivate: boolean,
  ) => {
    const visible = layerVisibility[id];
    const active = canActivate && activeLayer === id;
    return (
      <div
        key={id}
        className={cn(
          'flex items-center gap-2 rounded-md border px-2 py-1.5 transition-colors',
          active ? 'border-slate-600 bg-slate-800/60' : 'border-transparent',
        )}
      >
        <span className="h-3.5 w-3.5 shrink-0 rounded-sm" style={{ background: color }} />
        <span className="min-w-0 flex-1 font-mono text-[11px] text-slate-200">{label}</span>
        {canActivate && (
          <button
            type="button"
            title={active ? 'Активный слой' : 'Сделать активным'}
            onClick={() => setActiveLayer(id as 'F.Cu' | 'B.Cu')}
            className="text-slate-500 transition-colors hover:text-amber-300"
          >
            {active ? <CircleDot size={16} className="text-amber-400" /> : <Circle size={16} />}
          </button>
        )}
        <button
          type="button"
          title={visible ? 'Скрыть слой' : 'Показать слой'}
          onClick={() => toggleLayerVisibility(id)}
          className="text-slate-500 transition-colors hover:text-slate-200"
        >
          {visible ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
      <div className="mb-1 px-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">Медные слои</div>
      <div className="flex flex-col gap-1">
        {layerRow('F.Cu', 'F.Cu — верх', '#EF4444', true)}
        {layerRow('B.Cu', 'B.Cu — низ', '#3B82F6', true)}
      </div>

      <div className="mb-1 mt-3 px-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">Оформление</div>
      <div className="flex flex-col gap-1">
        {layerRow('F.Silkscreen', 'F.Silkscreen', '#E8EAED', false)}
        {layerRow('Edge.Cuts', 'Edge.Cuts — контур', '#FACC15', false)}
      </div>

      <div className="mb-1 mt-3 px-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">Прочее</div>
      <div className="flex items-center gap-2 rounded-md border border-transparent px-2 py-1.5">
        <Workflow size={14} className="shrink-0 text-slate-400" />
        <span className="min-w-0 flex-1 text-[11px] text-slate-300">Ratsnest (воздушные связи)</span>
        <button
          type="button"
          onClick={toggleRatsnest}
          className="text-slate-500 transition-colors hover:text-slate-200"
          title="Показать/скрыть неразведённые связи"
        >
          {showRatsnest ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>
      </div>

      <div className="mb-1 mt-3 px-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">Контур платы (Edge.Cuts)</div>
      <div className="flex items-center gap-2 rounded-md border border-slate-800 bg-slate-900/40 p-2">
        <label className="flex flex-1 flex-col gap-0.5 text-[9px] text-slate-500">
          Ширина, мм
          <input
            type="number" min={10} step={5} value={wStr}
            onChange={(e) => setWStr(e.target.value)}
            onBlur={applySize}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className="h-7 w-full rounded border border-slate-800 bg-slate-900 px-1.5 font-mono text-[11px] text-slate-200 outline-none focus:border-slate-600"
          />
        </label>
        <label className="flex flex-1 flex-col gap-0.5 text-[9px] text-slate-500">
          Высота, мм
          <input
            type="number" min={10} step={5} value={hStr}
            onChange={(e) => setHStr(e.target.value)}
            onBlur={applySize}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className="h-7 w-full rounded border border-slate-800 bg-slate-900 px-1.5 font-mono text-[11px] text-slate-200 outline-none focus:border-slate-600"
          />
        </label>
      </div>
      <p className="mt-2 px-1 text-[9px] leading-snug text-slate-600">
        Внутренние единицы хранения — нанометры (1 мм = 10⁶ нм); размеры конвертируются только на границах ввода/вывода.
      </p>
    </div>
  );
}

/* ========== вкладка «DRC» ========== */
function DrcTab() {
  const drcResults = useBoardStore((s) => s.drcResults);
  const drcRanAt = useBoardStore((s) => s.drcRanAt);
  const runDrcCheck = useBoardStore((s) => s.runDrcCheck);
  const clearDrc = useBoardStore((s) => s.clearDrc);
  const focusOn = useBoardStore((s) => s.focusOn);

  const errors = drcResults.filter((v) => v.severity === 'error').length;
  const warnings = drcResults.length - errors;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-slate-800 p-2">
        <button
          type="button"
          onClick={runDrcCheck}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-amber-500/50 bg-amber-500/15 text-[12px] font-bold text-amber-300 transition-colors hover:bg-amber-500/25"
        >
          <ShieldCheck size={16} /> Запустить проверку DRC
        </button>
        {drcRanAt !== null && (
          <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[10px]">
            <span className="font-mono text-slate-500">Проверено: {new Date(drcRanAt).toLocaleTimeString('ru-RU')}</span>
            <button type="button" onClick={clearDrc} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 transition-colors hover:bg-slate-800 hover:text-slate-300">
              <Trash2 size={11} /> Очистить
            </button>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {drcRanAt === null && (
          <div className="px-2 py-6 text-center text-[11px] leading-relaxed text-slate-500">
            Проверка ещё не запускалась.<br />
            DRC контролирует: зазор ≥ 6 mil, ширину ≥ 6 mil, связность цепей, courtyard и выход за контур.
          </div>
        )}
        {drcRanAt !== null && drcResults.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
            <CheckCircle2 size={36} className="text-emerald-400" strokeWidth={1.5} />
            <div className="text-[12px] font-semibold text-emerald-300">Нарушений не найдено</div>
            <div className="text-[10px] text-slate-500">Плата соответствует правилам проектирования</div>
          </div>
        )}
        {drcResults.length > 0 && (
          <>
            <div className="mb-1.5 flex items-center gap-2 px-1 text-[10px] font-semibold">
              <span className="rounded bg-red-500/15 px-1.5 py-0.5 font-mono text-red-400">{errors} ошибок</span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-400">{warnings} предупр.</span>
            </div>
            <div className="flex flex-col gap-1">
              {drcResults.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => focusOn(v.x, v.y)}
                  title="Кликните, чтобы показать на плате"
                  className="flex items-start gap-1.5 rounded-md border border-slate-800/80 bg-slate-900/40 p-1.5 text-left transition-colors hover:border-slate-700 hover:bg-slate-800/60"
                >
                  {v.severity === 'error'
                    ? <OctagonAlert size={13} className="mt-0.5 shrink-0 text-red-400" />
                    : <TriangleAlert size={13} className="mt-0.5 shrink-0 text-amber-400" />}
                  <span className="text-[10px] leading-snug text-slate-300">{v.message}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="border-t border-slate-800 px-2 py-1.5 text-[9px] leading-snug text-slate-600">
        Правила: зазор ≥ 6 mil (0.1524 мм) · ширина дорожки ≥ 6 mil · все выводы цепи соединены · courtyard не пересекаются
      </div>
    </div>
  );
}

/* ========== панель ========== */
const TABS: { id: SidebarTab; label: string; icon: React.ReactNode }[] = [
  { id: 'library', label: 'Библиотека', icon: <Component size={13} /> },
  { id: 'layers', label: 'Слои', icon: <Layers size={13} /> },
  { id: 'drc', label: 'DRC', icon: <ListChecks size={13} /> },
];

export default function SidePanel() {
  const sidebarTab = useBoardStore((s) => s.sidebarTab);
  const setSidebarTab = useBoardStore((s) => s.setSidebarTab);
  const drcCount = useBoardStore((s) => s.drcResults.length);

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800 bg-[#10151D] xl:w-72">
      <div className="flex shrink-0 gap-1 border-b border-slate-800 p-1.5">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSidebarTab(tab.id)}
            className={cn(
              'flex h-7 flex-1 items-center justify-center gap-1 rounded-md text-[10px] font-semibold transition-colors',
              sidebarTab === tab.id ? 'bg-slate-800 text-amber-300' : 'text-slate-500 hover:text-slate-300',
            )}
          >
            {tab.icon}
            {tab.label}
            {tab.id === 'drc' && drcCount > 0 && (
              <span className="rounded-full bg-red-500 px-1 font-mono text-[8px] font-bold text-white">{drcCount}</span>
            )}
          </button>
        ))}
      </div>
      {sidebarTab === 'library' && <LibraryTab />}
      {sidebarTab === 'layers' && <LayersTab />}
      {sidebarTab === 'drc' && <DrcTab />}
    </aside>
  );
}
