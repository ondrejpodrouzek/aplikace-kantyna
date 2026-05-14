import type { ReactNode } from 'react';

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <div className={`rounded-xl bg-white shadow-sm border border-stone-200 ${className}`}>
      {children}
    </div>
  );
}

export function CardHeader({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="px-4 py-3 border-b border-stone-200">{children}</div>;
}

export function CardBody({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  return <div className={`px-4 py-3 ${className}`}>{children}</div>;
}
