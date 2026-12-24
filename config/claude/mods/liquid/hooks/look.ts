import type { ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'

// Monochrome on near-black. Off-white is the accent; Nothing red is kept for real errors (and, in the
// backdrop, for the pointer dot and the REC dot). The other roles are greys of different lightness.
export const ROLES = {
  accent: '#E8E6E3',
  danger: '#D71921',
  success: '#C8C8C8',
  warning: '#A8A8A8',
  pro: '#8C8C8C',
} as const

const { theme, problems } = makeColors({
  label: 'LIQUID',
  only: 'dark',
  roles: { ...ROLES },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#0A0A0B',
        'surface-1': '#111113',
        'surface-2': '#161618',
        'surface-3': '#1C1C1F',
        'text-primary': '#E8E6E3',
        'text-secondary': '#BDBAB5',
        'text-muted': '#8F8B86',
      },
    },
  },
})

export const GLASS = { blur: 16, tint: '#0A0A0B', opacity: 0.6 } as const

export const LOOK: ThemeSetArgs = {
  colors: theme,
  backdrop: { scene: 'liquid', glass: GLASS },
}

/** The line that would stop Desktop painting this look, if any. */
export const UNPAINTED: string | undefined = problems.find(line => line.startsWith("Desktop won't paint"))

/** Every contrast note makeColors gave, for the ledger. */
export const PROBLEMS: readonly string[] = problems
