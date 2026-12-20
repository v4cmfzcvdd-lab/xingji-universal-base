import { useEffect, useState } from 'react';
import { CheckCircle2, Info, X, AlertTriangle } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; message: string; kind: ToastKind }

const listeners = new Set<(t: ToastItem) => void>();
let seq = 0;

export function toast(message: string, kind: ToastKind = 'info') {
  const item: ToastItem = { id: ++seq, message, kind };
  listeners.forEach((listener) => listener(item));
}

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const listener = (item: ToastItem) => {
      setItems((prev) => [...prev.slice(-3), item]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
      }, 3600);
    };
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  if (!items.length) return null;
  return (
    <div className="toast-host" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast toast-${item.kind}`} role="status">
          {item.kind === 'success' ? <CheckCircle2 size={18} /> : item.kind === 'error' ? <AlertTriangle size={18} /> : <Info size={18} />}
          <span>{item.message}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}>
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to legacy path */ }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
