import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

/**
 * Status pill. Text is always ink; accents are fills only
 * (orange and emerald fail contrast as text on white).
 */
const badgeVariants = cva(
  'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-[9px] text-xs font-medium text-ink',
  {
    variants: {
      tone: {
        neutral: 'bg-fill',
        outline: 'border border-line bg-white',
        orange: 'bg-orange',
        blue: 'bg-blue text-white',
        red: 'bg-red text-white',
        emerald: 'bg-emerald',
        dim: 'bg-fill text-muted',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

const dotColor = {
  ink: 'bg-ink',
  orange: 'bg-orange',
  blue: 'bg-blue',
  red: 'bg-red',
  emerald: 'bg-emerald',
} as const

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  dot?: keyof typeof dotColor
  pulse?: boolean
}

export function Badge({ className, tone, dot, pulse, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ tone }), className)} {...props}>
      {dot && (
        <span
          aria-hidden
          className={cn('size-1.5 rounded-full', dotColor[dot], pulse && 'animate-dot-pulse')}
        />
      )}
      {children}
    </span>
  )
}

export { badgeVariants }
