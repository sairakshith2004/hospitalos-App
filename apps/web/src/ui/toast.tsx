import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type Toast = Readonly<{ id: number; tone: 'success' | 'danger' | 'info'; text: string }>;

const ToastContext = createContext<((tone: Toast['tone'], text: string) => void) | null>(null);

/** One consistent pattern for "saved" / "failed" feedback, announced to screen readers. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly Toast[]>([]);
  const push = useCallback((tone: Toast['tone'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, 5000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastContext);
  if (!push) throw new Error('useToast outside ToastProvider');
  return useMemo(
    () => ({
      success: (text: string) => {
        push('success', text);
      },
      error: (text: string) => {
        push('danger', text);
      },
      info: (text: string) => {
        push('info', text);
      },
    }),
    [push],
  );
}
