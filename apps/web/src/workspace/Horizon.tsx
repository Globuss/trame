import { memo, useId } from 'react'

// Les lignes d’une même crête partagent un seul tracé SVG, quelle que soit la largeur du carnet.
function relief(count: number, profile: (t: number) => string) {
  return Array.from({ length: count }, (_, i) => profile(i / (count - 1))).join(' ')
}

const distant = relief(
  38,
  (t) =>
    `M0 ${132 + 58 * t} C110 ${126 + 68 * t} 158 ${58 + 104 * t} 245 ${71 + 96 * t} S388 ${112 + 90 * t} 508 ${68 + 76 * t} S614 ${72 + 68 * t} 705 ${36 + 89 * t}`,
)
const valley = relief(
  39,
  (t) =>
    `M10 ${154 + 52 * t} C154 ${145 + 74 * t} 231 ${124 + 64 * t} 335 ${76 + 67 * t} S480 ${4 + 166 * t} 610 ${70 + 110 * t} L700 ${102 + 90 * t}`,
)
const ridge = relief(
  43,
  (t) =>
    `M0 ${145 + 78 * t} C153 ${139 + 51 * t} 186 ${71 + 122 * t} 302 ${96 + 96 * t} S490 ${155 + 54 * t} 688 ${64 + 133 * t}`,
)
const crest = relief(
  50,
  (t) =>
    `M85 ${188 + t * 40} C264 ${171 + t * 7} 342 ${151 + t * 19} 446 ${108 + t * 105} S615 ${20 + t * 131} 672 ${26 + t * 105}`,
)

export const Horizon = memo(function Horizon() {
  const id = useId()
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 h-52 overflow-hidden mask-b-from-20% mask-b-to-50% select-none @max-[720px]:hidden print:hidden"
    >
      <svg
        viewBox="0 0 640 215"
        preserveAspectRatio="xMaxYMin slice"
        fill="none"
        className="absolute top-0 right-0 h-full w-[min(57%,46rem)] [mask-image:linear-gradient(to_right,transparent,black_54%)]"
      >
        <defs>
          <linearGradient id={id + 'fog'} x2="0" y2="1">
            <stop offset="0" stopColor="white" stopOpacity="0" />
            <stop offset=".6" stopColor="white" stopOpacity="0" />
            <stop offset=".97" stopColor="white" />
          </linearGradient>
          <linearGradient id={id + 'sky'} x2=".15" y2="1">
            <stop stopColor="var(--color-horizon-light)" stopOpacity=".13" />
            <stop offset=".62" stopColor="var(--color-horizon-light)" stopOpacity=".02" />
          </linearGradient>
        </defs>
        <rect width="640" height="215" fill={'url(#' + id + 'sky)'} />
        <circle cx="337" cy="68" r="32" fill="var(--color-sun)" />
        <path fill="white" d="M0 132 C110 126 158 58 245 71 S388 112 508 68 S614 72 705 36 V220H0Z" />
        <path d={distant} stroke="var(--color-horizon-light)" strokeWidth=".95" opacity=".8" />
        <path fill="white" d="M10 154 C154 145 231 124 335 76 S480 4 610 70 L700 102 V220H10Z" />
        <path d={valley} stroke="var(--color-horizon)" strokeWidth=".85" opacity=".58" />
        <path fill="white" fillOpacity=".87" d="M0 145 C153 139 186 71 302 96 S490 155 688 64 V220H0Z" />
        <path d={ridge} stroke="var(--color-horizon)" strokeWidth="1" opacity=".79" />
        <path fill="white" d="M85 188 C264 171 342 151 446 108 S615 20 672 26 V220H85Z" />
        <path d={crest} stroke="var(--color-primary)" strokeWidth="1" />
        <rect width="640" height="215" fill={'url(#' + id + 'fog)'} />
      </svg>
    </div>
  )
})
