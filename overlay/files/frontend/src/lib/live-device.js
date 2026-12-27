// A stable ID for this installation, used only to isolate MCP live snapshots.
// Never included in the synced profile, so another device cannot clear our session.
const KEY = 'gym_mcp_live_device'

/** The part of a push that says which device it comes from; empty without storage. */
export function liveDevice() {
  try {
    let id = localStorage.getItem(KEY)
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) {
      id = crypto.randomUUID()
      localStorage.setItem(KEY, id)
    }
    return { liveDeviceId: id }
  } catch { return {} }
}
