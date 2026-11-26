import { useEffect } from 'react';
import { Info, CheckCircle2, AlertTriangle } from 'lucide-react';
import TopBar from './components/TopBar';
import SidePanel from './components/SidePanel';
import CanvasView from './components/CanvasView';
import StatusBar from './components/StatusBar';
import { useBoardStore, type Toast } from './store/boardStore';
import { cn } from './lib/cn';

const AUTOSAVE_KEY = 'trace-pcb:autosave';

function ToastItem({ toast }: { toast: Toast }) {
  const dismissToast = useBoardStore((s) => s.dismissToast);
  useEffect(() => {
    const t = window.setTimeout(() => dismissToast(toast.id), 4200);
    return () => window.clearTimeout(t);
  }, [toast.id, dismissToast]);

  const Icon = toast.kind === 'success' ? CheckCircle2 : toast.kind === 'error' ? AlertTriangle : Info;
  return (
    <div
      className={cn(
        'flex max-w-md items-center gap-2 rounded-md border px-3 py-1.5 text-[11px] shadow-lg backdrop-blur-sm',
        toast.kind === 'success' && 'border-emerald-600/50 bg-emerald-950/80 text-emerald-300',
        toast.kind === 'error' && 'border-red-600/50 bg-red-950/80 text-red-300',
        toast.kind === 'info' && 'border-slate-700 bg-slate-900/85 text-slate-300',
      )}
    >
      <Icon size={14} className="shrink-0" />
      <span className="leading-snug">{toast.message}</span>
    </div>
  );
}

export default function App() {
  const toasts = useBoardStore((s) => s.toasts);

  // Восстановление автосохранения + подписка на изменения (дебаунс 700 мс)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (raw) {
        const ok = useBoardStore.getState().loadProjectJson(raw);
        if (ok) useBoardStore.getState().pushToast('Восстановлена предыдущая сессия', 'info');
      }
    } catch {
      // повреждённое автосохранение игнорируем
    }
    let timer: number | undefined;
    const unsub = useBoardStore.subscribe((s, prev) => {
      const projectChanged =
        s.components !== prev.components ||
        s.tracks !== prev.tracks ||
        s.vias !== prev.vias ||
        s.nets !== prev.nets ||
        s.boardWidth !== prev.boardWidth ||
        s.boardHeight !== prev.boardHeight ||
        s.boardName !== prev.boardName;
      if (!projectChanged) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try {
          localStorage.setItem(AUTOSAVE_KEY, useBoardStore.getState().exportSnapshotJson());
        } catch {
          // квота localStorage исчерпана — не критично
        }
      }, 700);
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0B0F17] text-slate-200">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <SidePanel />
        <main className="relative min-w-0 flex-1">
          <CanvasView />
        </main>
      </div>
      <StatusBar />

      {/* тосты */}
      <div className="pointer-events-none fixed bottom-10 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-1.5">
        {toasts.map((t) => <ToastItem key={t.id} toast={t} />)}
      </div>
    </div>
  );
}
