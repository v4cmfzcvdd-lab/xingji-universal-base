import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Loader2, RefreshCw, X, Sparkles, PartyPopper, AlertCircle } from 'lucide-react';
import { assetUrl } from '../lib/api';

export function Spinner({ size = 18, light = false }: { size?: number; light?: boolean }) {
  return <Loader2 size={size} className={`spin ${light ? 'spin-light' : ''}`} aria-hidden="true" />;
}

export function LoadingBlock({ label = '加载中…', minHeight = 220 }: { label?: string; minHeight?: number }) {
  return (
    <div className="loading-block" style={{ minHeight }} role="status">
      <Spinner size={26} />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBlock({ message, onRetry, minHeight = 200 }: { message: string; onRetry?: () => void; minHeight?: number }) {
  return (
    <div className="error-block" style={{ minHeight }} role="alert">
      <div className="error-icon"><AlertCircle size={24} /></div>
      <p>{message}</p>
      {onRetry ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          <RefreshCw size={14} /> 重新加载
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon || <Sparkles size={26} />}</div>
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {action}
    </div>
  );
}

export function PageHeader({ title, subtitle, right, onBack, transparent = false, className = '' }: {
  title: string; subtitle?: string; right?: ReactNode; onBack?: () => void | boolean; transparent?: boolean; className?: string;
}) {
  const navigate = useNavigate();
  const handleBack = () => {
    if (onBack) { const result = onBack(); if (result === false) return; }
    navigate(-1);
  };
  return (
    <header className={`page-header ${transparent ? 'page-header--transparent' : ''} ${className}`}>
      <button type="button" className="icon-btn page-header__back" aria-label="返回" onClick={handleBack}>
        <ChevronLeft size={22} />
      </button>
      <div className="page-header__titles">
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      <div className="page-header__right">{right}</div>
    </header>
  );
}

export function AssetImage({ src, alt, className = '', fallback = '星集优选' }: { src?: string | null; alt: string; className?: string; fallback?: string }) {
  if (!src) {
    return <div className={`asset-fallback ${className}`} role="img" aria-label={alt}><span>{fallback}</span></div>;
  }
  return (
    <img
      src={assetUrl(src)}
      alt={alt}
      className={className}
      loading="lazy"
      onError={(event) => {
        const target = event.currentTarget;
        target.style.display = 'none';
        const parent = target.parentElement;
        if (parent && !parent.querySelector('.asset-fallback')) {
          const div = document.createElement('div');
          div.className = 'asset-fallback';
          div.style.width = '100%';
          div.style.height = '100%';
          div.innerHTML = `<span>${fallback}</span>`;
          parent.appendChild(div);
        }
      }}
    />
  );
}

export function Modal({ open, onClose, title, children, footer, size = 'md', hideClose = false }: {
  open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl'; hideClose?: boolean;
}) {
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`modal-card modal-${size}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : '弹窗'}>
        {(title || !hideClose) ? (
          <div className="modal-head">
            <div className="modal-title">{title}</div>
            {!hideClose ? <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}><X size={20} /></button> : null}
          </div>
        ) : null}
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function PrizeResultModal({ open, onClose, result, kicker = '抽奖结果' }: {
  open: boolean; onClose: () => void;
  result: { emoji?: string; title?: string; label?: string; message?: string; type?: string; delivered?: boolean } | null;
  kicker?: string;
}) {
  if (!open || !result) return null;
  const isThanks = result.type === 'thanks' || result.label === '谢谢参与';
  return createPortal(
    <div className="result-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`result-card ${isThanks ? 'result-card--thanks' : ''}`} role="dialog" aria-modal="true" aria-label="抽奖结果">
        <div className="result-confetti" aria-hidden="true">
          {Array.from({ length: 18 }).map((_, i) => {
            const colors = ['#FF8A65', '#FFC93C', '#6C5CE7', '#2EC4B6', '#FF8FAB'];
            return (
              <i
                key={i}
                style={{
                  left: `${(i * 29 + 7) % 94}%`,
                  top: `${(i * 41 + 5) % 82}%`,
                  background: colors[i % colors.length],
                  transform: `rotate(${i * 37}deg)`,
                  animationDelay: `${i * 0.12}s`,
                }}
              />
            );
          })}
        </div>
        <p className="result-kicker">{kicker}</p>
        <div className="result-emoji">{isThanks ? '🍀' : (result.emoji || '🎁')}</div>
        <h2>{isThanks ? '差一点点，好运在下一把' : `恭喜获得 ${result.title || result.label || '好礼'}`}</h2>
        <p className="result-message">{result.message}</p>
        <div className="result-rule" />
        <p className="result-note">
          {isThanks ? '每日次数 0 点刷新，明天再来试试手气。' : result.type === 'physical' ? '实物奖品已登记，请留意客服联系。' : '奖励已发放到你的账户，可在「我的」中查看。'}
        </p>
        <button type="button" className="btn btn-primary btn-block result-btn" onClick={onClose}>
          <PartyPopper size={18} /> 开心收下
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function RichText({ text }: { text: string }) {
  const lines = String(text || '').split('\n');
  return (
    <div className="rich-text">
      {lines.map((line, lineIndex) => {
        const parts = line.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
        return (
          // eslint-disable-next-line react/no-array-index-key
          <p key={lineIndex} className={line.trim() === '' ? 'rich-line-empty' : ''}>
            {parts.map((part, i) => (part.startsWith('**') && part.endsWith('**')
              // eslint-disable-next-line react/no-array-index-key
              ? <strong key={i}>{part.slice(2, -2)}</strong>
              : <span key={i}>{part}</span>))}
          </p>
        );
      })}
    </div>
  );
}

export function ScoreRing({ score, size = 132, severity = 'healthy' }: { score: number; size?: number; severity?: string }) {
  const safe = Math.max(0, Math.min(100, score));
  const color = severity === 'critical' ? '#d64545' : severity === 'high' ? '#e07a3f' : severity === 'medium' ? '#d6a02f' : severity === 'low' ? '#8f8a9b' : '#1fa97f';
  return (
    <div
      className="score-ring"
      style={{
        width: size, height: size,
        background: `conic-gradient(${color} ${safe * 3.6}deg, rgba(255,255,255,.16) 0deg)`,
      }}
      role="img"
      aria-label={`安全评分 ${score} 分`}
    >
      <div className="score-ring__inner" style={{ color }}>
        <strong>{score}</strong>
        <span>安全评分</span>
      </div>
    </div>
  );
}
