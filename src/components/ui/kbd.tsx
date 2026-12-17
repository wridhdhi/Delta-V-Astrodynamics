import * as React from 'react'
import { cn } from '@/lib/utils'

/** Keyboard hint chip. `dark` is for use inside the black primary button. */
export function Kbd({
  className,
  dark,
  ...props
}: React.HTMLAttributes<HTMLElement> & { dark?: boolean }) {
  return (
    <kbd
      className={cn(
        'inline-flex items-center rounded-[5px] border px-1.5 py-px font-sans text-2xs font-medium',
        dark ? 'border-kbd-dark bg-kbd-dark text-[#E5E7EB]' : 'border-line bg-fill-soft text-muted',
        className,
      )}
      {...props}
    />
  )
}
