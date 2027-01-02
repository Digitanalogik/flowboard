import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { t } from '../i18n';

export type ToastKind = 'success' | 'error' | 'info';

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastTimerState {
  timer: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number | null;
  hovered: boolean;
  focused: boolean;
}

interface ToastContextValue {
  push: (kind: ToastKind, message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);
let nextToastId = 1;

export function useToasts(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context)
    throw new Error('useToasts must be used within a ToastProvider.');
  return context;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<number, ToastTimerState>());

  const dismiss = useCallback((id: number) => {
    setToasts(current => current.filter(toast => toast.id !== id));
    const entry = timers.current.get(id);
    if (entry) {
      if (entry.timer) clearTimeout(entry.timer);
      timers.current.delete(id);
    }
  }, []);

  const schedule = useCallback(
    (id: number, entry: ToastTimerState) => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.startedAt = Date.now();
      entry.timer = setTimeout(() => dismiss(id), entry.remainingMs);
    },
    [dismiss]
  );

  const pause = useCallback((id: number, source: 'hover' | 'focus') => {
    const entry = timers.current.get(id);
    if (!entry) return;
    if (source === 'hover') entry.hovered = true;
    else entry.focused = true;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
      if (entry.startedAt !== null) {
        entry.remainingMs = Math.max(
          0,
          entry.remainingMs - (Date.now() - entry.startedAt)
        );
        entry.startedAt = null;
      }
    }
  }, []);

  const resume = useCallback(
    (id: number, source: 'hover' | 'focus') => {
      const entry = timers.current.get(id);
      if (!entry) return;
      if (source === 'hover') entry.hovered = false;
      else entry.focused = false;
      if (!entry.hovered && !entry.focused && !entry.timer) {
        schedule(id, entry);
      }
    },
    [schedule]
  );

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const id = nextToastId++;
      const durationMs = kind === 'error' ? 8000 : 4000;
      setToasts(current => [...current.slice(-4), { id, kind, message }]);
      const entry: ToastTimerState = {
        timer: null,
        remainingMs: durationMs,
        startedAt: null,
        hovered: false,
        focused: false,
      };
      timers.current.set(id, entry);
      schedule(id, entry);
    },
    [schedule]
  );

  useEffect(() => {
    const activeIds = new Set(toasts.map(toast => toast.id));
    for (const [id, entry] of timers.current.entries()) {
      if (!activeIds.has(id)) {
        if (entry.timer) clearTimeout(entry.timer);
        timers.current.delete(id);
      }
    }
  }, [toasts]);

  useEffect(() => {
    const timerMap = timers.current;
    return () => {
      for (const entry of timerMap.values()) {
        if (entry.timer) clearTimeout(entry.timer);
      }
      timerMap.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div
        className="toast-stack"
        role="region"
        aria-label={t('Notifications')}
      >
        {toasts.map(toast => (
          <div
            key={toast.id}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            onMouseEnter={() => pause(toast.id, 'hover')}
            onMouseLeave={() => resume(toast.id, 'hover')}
            onFocus={() => pause(toast.id, 'focus')}
            onBlur={() => resume(toast.id, 'focus')}
          >
            <button
              type="button"
              className={`toast toast-${toast.kind}`}
              onClick={() => dismiss(toast.id)}
            >
              {toast.message}
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
