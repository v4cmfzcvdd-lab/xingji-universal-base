import type { CSSProperties } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { DetailDesign, DetailSection, Product } from '../lib/types';

const ICONS: Record<string, string> = {
  sparkles: '✨', leaf: '🌿', heart: '💛', coffee: '☕', package: '📦', home: '🏡', gift: '🎁',
  zap: '⚡', bluetooth: '🎧', award: '🏅', star: '⭐', shield: '🛡️', crown: '👑', droplet: '💧',
  sun: '☀️', moon: '🌙', feather: '🪶', check: '✅',
};

const FALLBACK_THEME = {
  primary: '#FF5A3C', accent: '#FFC93C', soft: '#FFF1EA', dark: '#2B1B21', gradient: ['#FF8A65', '#FFD37A'],
};

export function DetailDesignView({ design, product, className = '' }: {
  design?: DetailDesign | null; product?: Partial<Product>; className?: string;
}) {
  const theme = { ...FALLBACK_THEME, ...(design?.theme || {}) };
  const style = {
    '--d-primary': theme.primary,
    '--d-accent': theme.accent,
    '--d-soft': theme.soft,
    '--d-dark': theme.dark,
    '--d-grad-a': theme.gradient?.[0] || theme.primary,
    '--d-grad-b': theme.gradient?.[1] || theme.accent,
  } as CSSProperties;

  const sections = Array.isArray(design?.sections) ? design!.sections! : [];
  const points = Array.isArray(design?.sellingPoints) ? design!.sellingPoints! : [];

  if (!design || (!sections.length && !points.length && !product?.description)) return null;

  const renderSection = (section: DetailSection, index: number) => {
    switch (section.type) {
      case 'imageText':
        return (
          <section key={index} className="dd-block dd-story">
            {section.kicker ? <p className="dd-kicker">{section.kicker}</p> : null}
            <h3 className="dd-title">{section.title}</h3>
            <p className="dd-text">{section.text}</p>
            {section.bullets?.length ? (
              <ul className="dd-bullets">
                {section.bullets.map((bullet, i) => <li key={i}>{bullet}</li>)}
              </ul>
            ) : null}
          </section>
        );
      case 'highlights':
        return (
          <section key={index} className="dd-block">
            <h3 className="dd-title dd-title--center">{section.title}</h3>
            <div className="dd-highlights">
              {section.items.map((item, i) => (
                <div className="dd-highlight" key={i}>
                  <span className="dd-highlight__num">0{i + 1}</span>
                  <h4>{item.title}</h4>
                  <p>{item.desc}</p>
                </div>
              ))}
            </div>
          </section>
        );
      case 'specs':
        return (
          <section key={index} className="dd-block">
            <h3 className="dd-title dd-title--center">{section.title}</h3>
            <dl className="dd-specs">
              {section.items.map((item, i) => (
                <div className="dd-spec" key={i}>
                  <dt>{item.label}</dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        );
      case 'quote':
        return (
          <section key={index} className="dd-block">
            <blockquote className="dd-quote">
              <span className="dd-quote__mark">“</span>
              <p>{section.text}</p>
              {section.caption ? <cite>— {section.caption}</cite> : null}
            </blockquote>
          </section>
        );
      case 'faq':
        return (
          <section key={index} className="dd-block">
            <h3 className="dd-title">{section.title}</h3>
            <div className="dd-faq">
              {section.items.map((item, i) => (
                <details key={i} open={i === 0}>
                  <summary>{item.q}<span>+</span></summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </section>
        );
      case 'image':
        return (
          <section key={index} className="dd-block dd-image-block">
            {section.title ? <h3 className="dd-title">{section.title}</h3> : null}
            <img className="dd-image" src={section.image} alt={section.title || product?.title || '商品详情图'} loading="lazy" />
            {section.caption ? <p className="dd-image-caption">{section.caption}</p> : null}
          </section>
        );
      default:
        return null;
    }
  };

  return (
    <div className={`detail-design ${className}`} style={style}>
      {points.length ? (
        <section className="dd-points">
          {points.map((point, i) => (
            <div className="dd-point" key={i}>
              <span className="dd-point__icon" aria-hidden="true">{ICONS[point.icon] || '✨'}</span>
              <h4>{point.title}</h4>
              <p>{point.desc}</p>
            </div>
          ))}
        </section>
      ) : null}
      {!sections.length && product?.description ? (
        <section className="dd-block dd-story"><p className="dd-text">{product.description}</p></section>
      ) : null}
      {sections.map(renderSection)}
      {design.guarantee?.length ? (
        <section className="dd-guarantee">
          {design.guarantee.map((item) => (
            <span key={item}><ShieldCheck size={15} /> {item}</span>
          ))}
        </section>
      ) : null}
      {design.footerNote ? <p className="dd-footer-note">{design.footerNote}</p> : null}
    </div>
  );
}

export { ICONS };
