'use client';

import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { CheckCircle, XCircle, AlertTriangle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
  duration?: number;
  /** Buttons under the description. Clicking one runs it and closes the toast. */
  actions?: { label: string; onClick: () => void }[];
  /** Called when the person closes the toast with its X (not on timeout or an action). */
  onClose?: () => void;
  /** Set while the exit animation plays, just before the toast is removed. */
  leaving?: boolean;
}

const EXIT_MS = 120;

interface ToastContextType {
  toasts: ToastMessage[];
  addToast: (toast: Omit<ToastMessage, 'id'>) => void;
  removeToast: (id: string) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

const iconMap: Record<ToastType, React.ReactNode> = {
  success: <CheckCircle className="w-5 h-5 text-emerald-500" />,
  error: <XCircle className="w-5 h-5 text-red-500" />,
  warning: <AlertTriangle className="w-5 h-5 text-amber-500" />,
  info: <Info className="w-5 h-5 text-sky-500" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = (toast: Omit<ToastMessage, 'id'>) => {
    const id = Math.random().toString(36).substring(2, 9);
    const newToast: ToastMessage = {
      ...toast,
      id,
      duration: toast.duration ?? (toast.actions?.length ? 15000 : 5000),
    };
    setToasts((prev) => [...prev, newToast]);

    // Auto-remove after duration
    setTimeout(() => {
      removeToast(id);
    }, newToast.duration);
  };

  // Slide out first, then remove, so toasts don't vanish abruptly.
  const removeToast = (id: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((prev) => prev.filter((toast) => toast.id !== id)), EXIT_MS);
  };

  const success = (title: string, description?: string) => {
    addToast({ type: 'success', title, description });
  };

  const error = (title: string, description?: string) => {
    addToast({ type: 'error', title, description });
  };

  const warning = (title: string, description?: string) => {
    addToast({ type: 'warning', title, description });
  };

  const info = (title: string, description?: string) => {
    addToast({ type: 'info', title, description });
  };

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast, success, error, warning, info }}>
      {children}
      <div className="fixed right-4 top-20 z-50 flex lg:bottom-28 lg:top-auto w-[356px] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`island flex items-start gap-3 p-4 ${toast.leaving ? 'animate-toast-out' : 'animate-toast-in'}`}
            role={toast.type === 'error' ? 'alert' : 'status'}
          >
            <div className="flex-shrink-0 mt-0.5">
              {iconMap[toast.type]}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm text-foreground">{toast.title}</p>
              {toast.description && (
                <p className="mt-1 text-sm text-muted-foreground">{toast.description}</p>
              )}
              {toast.actions && toast.actions.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {toast.actions.map((a, i) => (
                    <button
                      key={a.label}
                      type="button"
                      className={`${i === 0 ? 'btn-primary' : 'btn-secondary'} !min-h-[36px] px-3 text-xs`}
                      onClick={() => {
                        a.onClick();
                        removeToast(toast.id);
                      }}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              onClick={() => {
                toast.onClose?.();
                removeToast(toast.id);
              }}
              type="button"
              // 44 px hit area; the negative margin keeps the visible layout unchanged.
              className="-m-3.5 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-island-muted hover:text-foreground"
              aria-label="Close notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (context === undefined) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
