import { useRef, useState } from 'react';
import {
  MousePointer2, Route, Undo2, Redo2, ShieldCheck, Download, Save, FolderOpen,
  Sparkles, FilePlus2, HelpCircle, Magnet, Maximize, ZoomIn, ZoomOut, X, Zap,
} from 'lucide-react';
import { useBoardStore } from '../store/boardStore';
import { TRACK_WIDTHS, GRID_STEPS } from '../lib/units';
import { generateGerbers, safeName } from '../lib/gerber';
import { downloadProjectJson } from './CanvasView';
import { cn } from '../lib/cn';

function IconButton({
  title, onClick, active, disabled, children, accent,
}: {
  title: string; onClick: () => void; active?: boolean; disabled?: boolean; children: React.ReactNode; accent?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-transparent text-slate-300 transition-colors',
        'hover:bg-slate-800 hover:text-white',
        active && 'border-slate-700 bg-slate-800 text-amber-300',
        accent && 'border-emerald-600/60 bg-emerald-600/15 text-emerald-300 hover:bg-emerald-600/25 hover:text-emerald-200',
        disabled && 'cursor-not-allowed opacity-35 hover:bg-transparent hover:text-slate-300',
      )}
    >
      {children}
    </button>
  );
}

const Divider = () => <div className="mx-1 h-5 w-px shrink-0 bg-slate-800" />;

export default function TopBar() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const tool = useBoardStore((s) => s.tool);
  const setTool = useBoardStore((s) => s.setTool);
  const activeLayer = useBoardStore((s) => s.activeLayer);
  const setActiveLayer = useBoardStore((s) => s.setActiveLayer);
  const trackWidth = useBoardStore((s) => s.trackWidth);
  const setTrackWidth = useBoardStore((s) => s.setTrackWidth);
  const gridStep = useBoardStore((s) => s.gridStep);
  const setGridStep = useBoardStore((s) => s.setGridStep);
  const snapEnabled = useBoardStore((s) => s.snapEnabled);
  const setSnapEnabled = useBoardStore((s) => s.setSnapEnabled);
  const boardName = useBoardStore((s) => s.boardName);
  const setBoardName = useBoardStore((s) => s.setBoardName);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const pastLen = useBoardStore((s) => s.past.length);
  const futureLen = useBoardStore((s) => s.future.length);
  const runDrcCheck = useBoardStore((s) => s.runDrcCheck);
  const drcCount = useBoardStore((s) => s.drcResults.length);
  const loadDemoProject = useBoardStore((s) => s.loadDemoProject);
  const newProject = useBoardStore((s) => s.newProject);
  const loadProjectJson = useBoardStore((s) => s.loadProjectJson);
  const dispatchViewCommand = useBoardStore((s) => s.dispatchViewCommand);
  const pushToast = useBoardStore((s) => s.pushToast);

  const exportGerber = async () => {
    try {
      const st = useBoardStore.getState();
      const bundle = generateGerbers({
        boardName: st.boardName,
        boardWidth: st.boardWidth,
        boardHeight: st.boardHeight,
        components: st.components,
        tracks: st.tracks,
        vias: st.vias,
        nets: st.nets,
        refCounters: st.refCounters,
        netCounter: st.netCounter,
      });
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      for (const f of bundle.files) zip.file(f.name, f.content);
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName(st.boardName)}-gerbers.zip`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(`Gerber RS-274X экспортирован (${bundle.files.length} файлов в zip)`, 'success');
    } catch (e) {
      pushToast(`Ошибка экспорта: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };

  const onLoadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    loadProjectJson(text);
  };

  return (
    <header className="flex h-12 shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-800 bg-[#0F141B] px-2 text-[12px]">
      {/* логотип */}
      <div className="flex shrink-0 items-center gap-2 pl-1 pr-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-md border border-amber-400/40 bg-amber-400/10">
          <Zap size={16} strokeWidth={2.2} className="text-amber-400" fill="currentColor" />
        </div>
        <div className="leading-tight">
          <div className="text-[13px] font-bold tracking-wide text-slate-100">Trace</div>
          <div className="hidden text-[9px] font-medium uppercase tracking-widest text-slate-500 sm:block">PCB Editor</div>
        </div>
      </div>

      {/* имя проекта */}
      <input
        value={boardName}
        onChange={(e) => setBoardName(e.target.value)}
        spellCheck={false}
        className="h-7 w-36 shrink-0 rounded-md border border-slate-800 bg-slate-900/60 px-2 text-[12px] text-slate-200 outline-none transition-colors focus:border-slate-600"
        title="Имя проекта"
      />

      <Divider />

      {/* инструменты */}
      <IconButton title="Выбор и перемещение (V)" active={tool === 'select'} onClick={() => setTool('select')}>
        <MousePointer2 size={16} />
      </IconButton>
      <IconButton title="Трассировка дорожек (X)" active={tool === 'route'} onClick={() => setTool('route')}>
        <Route size={16} />
      </IconButton>

      <Divider />

      {/* активный слой меди */}
      <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-slate-800 bg-slate-900/60 p-0.5" title="Активный медный слой (L / *)">
        <button
          type="button"
          onClick={() => setActiveLayer('F.Cu')}
          className={cn(
            'h-6 rounded px-2 text-[11px] font-bold tracking-wide transition-colors',
            activeLayer === 'F.Cu' ? 'bg-red-500/25 text-red-300 ring-1 ring-inset ring-red-500/60' : 'text-slate-500 hover:text-slate-300',
          )}
        >F.Cu</button>
        <button
          type="button"
          onClick={() => setActiveLayer('B.Cu')}
          className={cn(
            'h-6 rounded px-2 text-[11px] font-bold tracking-wide transition-colors',
            activeLayer === 'B.Cu' ? 'bg-blue-500/25 text-blue-300 ring-1 ring-inset ring-blue-500/60' : 'text-slate-500 hover:text-slate-300',
          )}
        >B.Cu</button>
      </div>

      <Divider />

      {/* ширина дорожки */}
      <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-slate-800 bg-slate-900/60 p-0.5" title="Ширина дорожки">
        {TRACK_WIDTHS.map((tw) => (
          <button
            key={tw.value}
            type="button"
            onClick={() => setTrackWidth(tw.value)}
            className={cn(
              'h-6 rounded px-2 font-mono text-[11px] transition-colors',
              trackWidth === tw.value ? 'bg-slate-700 text-amber-300' : 'text-slate-500 hover:text-slate-300',
            )}
          >
            {tw.label}
          </button>
        ))}
      </div>

      {/* шаг сетки */}
      <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-slate-800 bg-slate-900/60 p-0.5" title="Шаг сетки (G — переключить)">
        {GRID_STEPS.map((g) => (
          <button
            key={g.value}
            type="button"
            onClick={() => setGridStep(g.value)}
            className={cn(
              'h-6 rounded px-1.5 font-mono text-[10px] transition-colors',
              gridStep === g.value ? 'bg-slate-700 text-amber-300' : 'text-slate-500 hover:text-slate-300',
            )}
          >
            {g.label}
          </button>
        ))}
      </div>

      <IconButton title={snapEnabled ? 'Снап к сетке: включён' : 'Снап к сетке: выключен'} active={snapEnabled} onClick={() => setSnapEnabled(!snapEnabled)}>
        <Magnet size={16} />
      </IconButton>

      <Divider />

      {/* вид */}
      <IconButton title="Показать всю плату (F)" onClick={() => dispatchViewCommand('fit')}>
        <Maximize size={15} />
      </IconButton>
      <IconButton title="Приблизить" onClick={() => dispatchViewCommand('zoomIn')}>
        <ZoomIn size={15} />
      </IconButton>
      <IconButton title="Отдалить" onClick={() => dispatchViewCommand('zoomOut')}>
        <ZoomOut size={15} />
      </IconButton>

      <Divider />

      {/* история */}
      <IconButton title="Отменить (U / Ctrl+Z)" onClick={undo} disabled={pastLen === 0}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton title="Повторить (Shift+U / Ctrl+Y)" onClick={redo} disabled={futureLen === 0}>
        <Redo2 size={16} />
      </IconButton>

      <Divider />

      {/* DRC */}
      <button
        type="button"
        onClick={runDrcCheck}
        title="Проверка правил проектирования (DRC)"
        className="relative flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 text-[11px] font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
      >
        <ShieldCheck size={15} />
        <span className="hidden lg:inline">DRC</span>
        {drcCount > 0 && (
          <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white">
            {drcCount}
          </span>
        )}
      </button>

      {/* экспорт Gerber */}
      <button
        type="button"
        onClick={exportGerber}
        title="Экспорт Gerber RS-274X (+ Excellon DRL) в zip"
        className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-emerald-600/60 bg-emerald-600/20 px-2.5 text-[11px] font-bold text-emerald-300 transition-colors hover:bg-emerald-600/30"
      >
        <Download size={15} />
        <span className="hidden md:inline">Gerber</span>
      </button>

      {/* файловые операции */}
      <IconButton title="Сохранить проект (.trace.json, Ctrl+S)" onClick={downloadProjectJson}>
        <Save size={16} />
      </IconButton>
      <IconButton title="Открыть проект (.trace.json)" onClick={() => fileInputRef.current?.click()}>
        <FolderOpen size={16} />
      </IconButton>
      <IconButton title="Новый пустой проект" onClick={() => {
        if (window.confirm('Создать новый пустой проект? Текущие изменения будут потеряны (они останутся в undo).')) newProject();
      }}>
        <FilePlus2 size={16} />
      </IconButton>
      <IconButton title="Загрузить демо-плату с ошибками DRC" onClick={() => {
        if (window.confirm('Загрузить демо-проект вместо текущего?')) loadDemoProject();
      }}>
        <Sparkles size={16} />
      </IconButton>
      <input ref={fileInputRef} type="file" accept=".json,application/json" className="hidden" onChange={onLoadFile} />

      <Divider />

      <IconButton title="Горячие клавиши" onClick={() => setHelpOpen(true)}>
        <HelpCircle size={16} />
      </IconButton>

      {/* ===== модал: горячие клавиши ===== */}
      {helpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setHelpOpen(false)}>
          <div
            className="max-h-[80vh] w-[520px] overflow-auto rounded-lg border border-slate-700 bg-slate-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-100">Горячие клавиши (как в KiCad)</h2>
              <button type="button" onClick={() => setHelpOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
              {SHORTCUTS.map(([key, action]) => (
                <div key={key} className="flex items-center justify-between gap-3 border-b border-slate-800/70 py-1">
                  <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">{key}</kbd>
                  <span className="text-right text-slate-300">{action}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-snug text-slate-500">
              Панорама: средняя кнопка мыши, пробел + ЛКМ или правая кнопка. Масштаб: колесо мыши.
              Точный выбор действий — двойной клик по площадке начинает трассировку.
            </p>
          </div>
        </div>
      )}
    </header>
  );
}

const SHORTCUTS: [string, string][] = [
  ['R', 'Повернуть компонент / «привидение» на 90°'],
  ['M', 'Переместить выбранный компонент'],
  ['Del / Backspace', 'Удалить выбранное (Backspace — отменить точку трассы)'],
  ['X', 'Инструмент «Трассировка»'],
  ['V', 'Инструмент «Выбор»'],
  ['U / Shift+U', 'Отменить / Повторить'],
  ['Ctrl+Z / Ctrl+Y', 'Отменить / Повторить'],
  ['Ctrl+S', 'Сохранить проект (.trace.json)'],
  ['L / *', 'Сменить медный слой (при трассировке — поставить via)'],
  ['G', 'Переключить шаг сетки'],
  ['F', 'Вся плата в окне'],
  ['Esc', 'Отмена трассы / размещения / выделения'],
  ['Колесо мыши', 'Масштаб относительно курсора'],
];

