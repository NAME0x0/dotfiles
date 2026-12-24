import type { EngineInterface, Register, Timer } from 'claude-code'

import { LOOK, UNPAINTED } from './look'
import { LIQUID_ALT, LIQUID_SVG } from './scene.svg'
import { SIGNAL_CELLS } from './signal'
import { EMPTY_QUEUE, NEUTRAL, addResult, flipRing, nextRelease, sameValues, withHelper, withTurn } from './state'
import type { RingQueue, SceneValues } from './state'
import { SIGNAL_KEY, claimStart, followValues, signalCells, startTerminal } from './terminal'

const PLUGIN = 'liquid'
const OFF = 'off'

/** What the shader is told about the session: the three names hooks/scene.ts declares. */
let values: SceneValues = NEUTRAL
/** Tool rings owed, and when the last one left. */
let queue: RingQueue = EMPTY_QUEUE
/** The one timer: the next release of an owed ring. At most one is pending. */
let timer: Timer | undefined
/** Sends new values to the Backdrop only when one changed: state, never a stream. The terminal side eases its own. */
function show($: EngineInterface, next: SceneValues, ringFired = false) {
  followValues($, next, ringFired)
  if (sameValues(values, next)) return
  values = next
  $.ui.invalidate('ui.render')
}

/** Releases an owed ring if one may leave now, and keeps one timer for the next. */
async function pump($: EngineInterface) {
  const release = nextRelease(queue, await $.clock.now())
  queue = release.queue
  if (release.fire) show($, flipRing(values), true)
  if (release.waitMs !== undefined && timer === undefined) {
    timer = $.clock.after(release.waitMs, () => {
      timer = undefined
      pump($).catch(() => undefined)
    })
  }
}

async function setLook($: EngineInterface) {
  if (UNPAINTED !== undefined) {
    $.ui.toast(UNPAINTED)
  }
  const set = await $.theme.set(LOOK)
  // Not drawn but with a request id: the theme stands and draws when Desktop or mobile attaches (a terminal-only
  // session, every time). Only a theme that does not stand is worth the status line.
  if (!set.isDrawn && set.requestId === undefined) {
    $.ui.status(set.reason)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: PLUGIN, description: 'Turn the LIQUID theme on or off' })
    values = NEUTRAL
    queue = EMPTY_QUEUE
    timer?.cancel()
    timer = undefined
    const isOn = (await $.store.get(OFF)) !== true
    if (isOn) {
      await setLook($)
    }
    await startTerminal($, isOn)
    return next(e)
  })

  on('command.run', { command: PLUGIN }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off') {
      await $.store.set(OFF, true)
      await $.theme.clear()
      await startTerminal($, false)
      $.ui.invalidate('ui.render')
      return { text: 'LIQUID is off. Type /liquid on to bring it back.' }
    }
    if (arg === 'on') {
      await $.store.set(OFF, false)
      await setLook($)
      await startTerminal($, true)
      $.ui.invalidate('ui.render')
      return { text: 'LIQUID is on.' }
    }
    return { text: 'Usage: /liquid on | off' }
  })

  // Only the main loop's turns: a subagent's turn also starts and ends here, with an agentId.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) show($, withTurn(values, true))
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) show($, withTurn(values, false))
    return next(e)
  })

  // A helper counts while its Agent call runs, and stops counting however the call ends.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    show($, withHelper(values, 1))
    try {
      return await next(e)
    } finally {
      show($, withHelper(values, -1))
    }
  })

  // Each answered call owes one ring; a deny owes nothing.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined) {
      queue = addResult(queue)
      await pump($)
    }
    return result
  }).catch(($, e, next) => next(e))

  // The terminal signal: two cells in the bottom-right corner of the Underlay, for the WT shader (hooks/terminal.ts).
  on('ui.render', { component: 'Underlay' }, ($, e, next) => {
    if (e.surface !== 'terminal' || e.plugin !== PLUGIN) return next(e)
    // After a hooks reload (compose rewrites hooks/scene.ts on each run) session.start does not run again: start here.
    if (claimStart()) {
      ;(async () => {
        await startTerminal($, (await $.store.get(OFF)) !== true)
        $.ui.invalidate('ui.render')
      })().catch(() => undefined)
    }
    const cells = signalCells()
    if (cells === undefined) return next(e)
    const { Box, Raster } = $.ui.resolve(e)
    return (
      <Box>
        <Box position="absolute" bottom={0} right={0}>
          <Raster key={SIGNAL_KEY} columns={SIGNAL_CELLS} rows={1} cells={cells} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.props.plugin !== PLUGIN || (e.surface !== 'desktop' && e.surface !== 'mobile')) {
      return next(e)
    }
    const { Shader, Svg } = $.ui.resolve(e)
    return (
      <Shader module="./scene.ts" values={values}>
        <Svg source={LIQUID_SVG} alt={LIQUID_ALT} />
      </Shader>
    )
  })
}
