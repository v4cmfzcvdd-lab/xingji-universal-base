import type { ReactNode } from 'react';

export default function AdminPageHeader({ title, subtitle, children, kicker }: { title: string; subtitle?: string; children?: ReactNode; kicker?: string }) {
  return (
    <header className="admin-page-header">
      <div>
        {kicker ? <p className="admin-kicker">{kicker}</p> : null}
        <h1>{title}</h1>
        {subtitle ? <p className="admin-page-header__sub">{subtitle}</p> : null}
      </div>
      {children ? <div className="admin-page-header__actions">{children}</div> : null}
    </header>
  );
}
