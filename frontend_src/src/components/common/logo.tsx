import { cn } from '@/lib/utils'

export function Logo({ className, size = 28 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={cn('shrink-0', className)} aria-hidden>
      <rect width="64" height="64" rx="14" className="fill-pine" />
      <path d="M32 12c-9 8-14 16-14 26a14 14 0 0 0 28 0c0-10-5-18-14-26z" className="fill-paper" />
      <path d="M32 20v30M32 30c-4-1-7-4-9-8M32 38c4-1 7-4 9-8" className="stroke-pine" strokeWidth="2.2" strokeLinecap="round" fill="none" />
    </svg>
  )
}
