import type { ComponentProps } from 'react';

export function BrandWheel(props: ComponentProps<'svg'>) {
  return (
    <span className="brand-icon" aria-hidden="true">
      <svg viewBox="0 0 64 64" fill="none" focusable="false" {...props}>
        <path fillRule="evenodd" d="M6 28h9c7 0 9-6 17-6s10 6 17 6h9v8h-9c-8 0-13 5-13 13v9h-8v-9c0-8-5-13-13-13H6ZM32 26a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z" fill="currentColor" />
        <circle cx="32" cy="32" r="27" stroke="currentColor" strokeWidth="6.5" />
      </svg>
    </span>
  );
}
