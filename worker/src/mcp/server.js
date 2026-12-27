/* The MCP server of the Worker: upstream's tools, some of them with a richer answer, and our own.
   Nothing here changes a file of upstream/mcp. A tool upstream adds is served on the next deploy. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ALL_TOOLS, INSTRUCTIONS as UPSTREAM_INSTRUCTIONS, VERSION } from '../../../upstream/mcp/src/server.js'
import { ignoredFields, withIgnored } from '../../../upstream/mcp/src/ignored-fields.js'
import { estimate1rm, getStrengthProgress } from './strength.js'
import { getWorkout, listWorkouts } from './workouts.js'
import { GYM_TOOLS } from './gym-tools.js'
import { updateWorkoutTool } from './workout-edit-tools.js'

const OURS = [getStrengthProgress, estimate1rm, listWorkouts, getWorkout, ...GYM_TOOLS, updateWorkoutTool]
const names = new Set(OURS.map(tool => tool.name))
export const TOOLS = [...OURS, ...ALL_TOOLS.filter(tool => !names.has(tool.name))]

export const INSTRUCTIONS = [
  UPSTREAM_INSTRUCTIONS,
  'For how strong the user is and how that develops, prefer get_strength_progress (estimated 10RM) to estimate_1rm.',
  'Gyms: list_gyms first. To create, rename or switch gyms, or keep an exercise\'s numbers per gym, call update_gyms; to file past workouts to a gym and recompute their trophies, call assign_workouts_gym. Both with dry_run: true first, and save only after the user agrees.',
  'To correct a set of a workout already logged, use update_workout with dry_run: true first, and save only after the user agrees.',
].join(' ')

// Every tool that saves can show what it would save.
const writes = tool => 'dry_run' in tool.schema

/** `around(fn)` runs each call with the owner's profile. `fetchImpl` is how the write tools reach it. */
export function buildServer({ around, fetchImpl }) {
  const server = new McpServer({ name: 'opengym', title: 'openGym', version: VERSION, websiteUrl: 'https://opengym.ch' }, { instructions: INSTRUCTIONS })
  for (const tool of TOOLS) {
    const annotations = writes(tool)
      ? { readOnlyHint: false, destructiveHint: tool.name === 'delete_routine', idempotentHint: tool.name === 'log_workout', openWorldHint: false }
      : { readOnlyHint: true, openWorldHint: false }
    const inputSchema = writes(tool) ? z.looseObject(tool.schema) : tool.schema
    server.registerTool(tool.name, { description: tool.description, inputSchema, annotations }, async (params = {}) => {
      try {
        const ignored = writes(tool) ? ignoredFields(tool.schema, params) : []
        const result = await around(() => tool.handler(params, { fetchImpl }))
        return { content: [{ type: 'text', text: JSON.stringify(withIgnored(result, ignored), null, 2) }] }
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: `${err.code || 'ERROR'}: ${err.message}` }] }
      }
    })
  }
  return server
}
