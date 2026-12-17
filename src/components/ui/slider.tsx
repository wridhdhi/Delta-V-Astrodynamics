import * as React from 'react'
import * as SliderPrimitive from '@radix-ui/react-slider'
import { cn } from '@/lib/utils'

const rangeTone = {
  ink: 'bg-ink',
  orange: 'bg-orange',
  blue: 'bg-blue',
  emerald: 'bg-emerald',
} as const

type SliderProps = React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
  /** Fill colour of the range: the stage's fuel colour. */
  tone?: keyof typeof rangeTone
  /** Ring the thumb in blue (selected stage). */
  selected?: boolean
}

/** Hairline slider: 2 px track, 14 px ring thumb (mockup Stack card). */
const Slider = React.forwardRef<React.ElementRef<typeof SliderPrimitive.Root>, SliderProps>(
  ({ className, tone = 'ink', selected, 'aria-label': ariaLabel, ...props }, ref) => (
    <SliderPrimitive.Root
      ref={ref}
      className={cn('relative flex h-3.5 w-full touch-none select-none items-center data-[disabled]:opacity-50', className)}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-0.5 w-full grow overflow-hidden rounded-[1px] bg-line">
        <SliderPrimitive.Range className={cn('absolute h-full', rangeTone[tone])} />
      </SliderPrimitive.Track>
      {/* The label goes on the thumb: it is the element with role=slider. */}
      <SliderPrimitive.Thumb
        aria-label={ariaLabel}
        className={cn(
          'block size-3.5 rounded-full border-[1.5px] bg-white transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue/40',
          selected ? 'border-blue' : 'border-ink',
        )}
      />
    </SliderPrimitive.Root>
  ),
)
Slider.displayName = SliderPrimitive.Root.displayName

export { Slider }
