export type HubLevel = 'ok' | 'warn' | 'alert'
export type HubAction = { label: string; command: string }
export type HubTile = {
  id: string
  title: string
  level: HubLevel
  band?: string
  lines: string[]
  actions?: HubAction[]
  order?: number
}
export type HubTiles = Record<string, HubTile>

declare module 'claude-code' {
  interface PluginState {
    hub: { tiles: HubTiles; dismissed: string[] }
  }
}
