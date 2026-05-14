import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  loading?: boolean;
  children: ReactNode;
}

const VARIANTS = {
  primary: 'bg-brand-600 hover:bg-brand-700 text-white focus-visible:ring-brand-500',
  secondary: 'bg-white text-stone-900 border border-stone-300 hover:bg-stone-50 focus-visible:ring-stone-400',
  danger: 'bg-red-600 hover:bg-red-700 text-white focus-visible:ring-red-500',
  ghost: 'text-stone-700 hover:bg-stone-100 focus-visible:ring-stone-400',
} as const;

export function Button({
  variant = 'primary',
  loading = false,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonProps): React.JSX.Element {
  const base =
    'inline-flex items-center justify-center rounded-md px-3 py-2 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed';
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`${base} ${VARIANTS[variant]} ${className}`}
    >
      {loading ? (
        <span className="inline-block h-4 w-4 mr-2 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : null}
      {children}
    </button>
  );
}
