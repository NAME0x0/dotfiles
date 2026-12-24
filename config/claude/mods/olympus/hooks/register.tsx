import type { EngineInterface, Register } from 'claude-code'

import { LOOK, UNPAINTED } from './look'
import { OLYMPUS_ALT, OLYMPUS_SVG } from './scene.svg'
import { NEUTRAL, sameValues, withHelper, withToolResult, withTurn } from './state'
import type { SceneValues } from './state'

const PLUGIN = 'olympus'
const OFF = 'off'

/** What the shader is told about the session: the four names hooks/scene.ts declares. */
let values: SceneValues = NEUTRAL

/** Sends new values to the Backdrop only when one changed: state, never a stream. */
function show($: EngineInterface, next: SceneValues) {
  if (sameValues(values, next)) return
  values = next
  $.ui.invalidate('ui.render')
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
    await $.command.register({ name: PLUGIN, description: 'Turn the Olympus wallpaper on or off' })
    values = withTurn(NEUTRAL, false, await $.clock.now())
    if ((await $.store.get(OFF)) !== true) {
      await setLook($)
    }
    return next(e)
  })

  on('command.run', { command: PLUGIN }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off') {
      await $.store.set(OFF, true)
      await $.theme.clear()
      return { text: 'Olympus is off. Type /olympus on to bring it back.' }
    }
    if (arg === 'on') {
      await $.store.set(OFF, false)
      await setLook($)
      return { text: 'Olympus is on.' }
    }
    return { text: 'Usage: /olympus on | off' }
  })

  // Only the main loop's turns: a subagent's turn also starts and ends here, with an agentId.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) show($, withTurn(values, true, await $.clock.now()))
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) show($, withTurn(values, false, await $.clock.now()))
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

  // Any answered call: an error sets trouble until the next good result (which may carry no isError at all).
  // A deny changes nothing.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined) {
      show($, withToolResult(values, result.isError === true))
    }
    return result
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.props.plugin !== PLUGIN || (e.surface !== 'desktop' && e.surface !== 'mobile')) {
      return next(e)
    }
    const { Shader, Svg } = $.ui.resolve(e)
    return (
      <Shader module="./scene.ts" values={values}>
        <Svg source={OLYMPUS_SVG} alt={OLYMPUS_ALT} />
      </Shader>
    )
  })
}
