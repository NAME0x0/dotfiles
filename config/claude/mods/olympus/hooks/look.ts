import type { ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'

// Marble on near-black: neutral greys, Claude terracotta as the one accent.
const { theme, problems } = makeColors({
  label: 'Olympus',
  only: 'dark',
  roles: { accent: '#D97757', danger: '#C4554D', success: '#6E9E6B', warning: '#C9A24A', pro: '#8C7BB8' },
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
  backdrop: { scene: 'olympus', glass: GLASS },
}

/** The line that would stop Desktop painting this look, if any. */
export const UNPAINTED: string | undefined = problems.find(line => line.startsWith("Desktop won't paint"))
