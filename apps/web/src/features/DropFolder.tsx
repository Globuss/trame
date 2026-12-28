import { memo, useId } from 'react'

// Les lignes du rabat reprennent le tracé de la couverture du carnet.
const lines = Array.from(
  { length: 14 },
  (_, i) => `M11 ${97 + i} C45 ${68 + i * 1.6} 68 ${112 + i} 130 ${59 + i * 2.7}`,
).join(' ')

export const DropFolder = memo(function DropFolder({ className }: { className?: string }) {
  const clip = useId()
  const flap =
    'M18 65Q17 60 23 60H55Q59 60 63 64L69 69H123Q128 69 127 75L121 102Q120 108 114 108H32Q26 108 25 102Z'
  return (
    <svg aria-hidden="true" viewBox="0 0 144 120" className={className} fill="none">
      <defs>
        <clipPath id={clip}>
          <path d={flap} />
        </clipPath>
      </defs>
      <ellipse cx="74" cy="109" rx="45" ry="3" fill="var(--color-primary)" opacity=".1" />
      <path d="M25 100L20 48Q19 42 25 42H115Q121 42 121 48L119 100Z" fill="currentColor" />
      <g className="motion-safe:transition-transform motion-safe:duration-200 ease-paper group-data-ready/drop:-translate-y-1.5 group-hover/drop:-translate-y-1">
        <g transform="rotate(-13 59 66)">
          <rect
            x="34"
            y="16"
            width="57"
            height="75"
            rx="5"
            fill="var(--color-background)"
            stroke="var(--color-horizon-light)"
          />
          <rect x="41" y="24" width="43" height="7" rx="1" fill="var(--color-cover-green)" />
          <path
            d="M41 37H84M41 44H84M41 51H84M41 58H84M41 65H84M52 31V70M66 31V70"
            stroke="var(--color-horizon-light)"
          />
        </g>
        <g transform="rotate(10 86 55)">
          <rect
            x="59"
            y="12"
            width="55"
            height="76"
            rx="5"
            fill="var(--color-background)"
            stroke="var(--color-horizon-light)"
          />
          <path
            d="M67 21H89M67 26H80"
            stroke="var(--color-horizon-light)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="97" cy="34" r="6" fill="var(--color-sun)" />
          <path d="M66 55L79 41L91 47L107 32V59H66Z" fill="var(--color-active)" />
          <path
            d="M66 55L79 41L91 47L107 32"
            stroke="var(--color-chart)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>
      <path d={flap} fill="currentColor" />
      <path
        d={lines}
        clipPath={'url(#' + clip + ')'}
        stroke="var(--color-background)"
        opacity=".34"
        strokeWidth=".7"
      />
    </svg>
  )
})
