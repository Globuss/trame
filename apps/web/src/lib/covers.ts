import type { CoverColor } from '@trame/domain'

export const defaultCover: CoverColor = 'blue'
export const covers = {
  blue: { name: 'Bleu', color: 'text-cover-blue' },
  green: { name: 'Vert', color: 'text-cover-green' },
  orange: { name: 'Orange', color: 'text-cover-orange' },
  iris: { name: 'Iris', color: 'text-cover-iris' },
  rose: { name: 'Rose', color: 'text-cover-rose' },
  slate: { name: 'Ardoise', color: 'text-cover-slate' },
} satisfies Record<CoverColor, { name: string; color: string }>
