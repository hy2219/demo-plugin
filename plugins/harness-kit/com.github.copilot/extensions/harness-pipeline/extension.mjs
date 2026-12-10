import { CanvasError, createCanvas, joinSession } from '@github/copilot-sdk/extension'
import { autoOpenRoot } from './pipeline.mjs'
import { rootOf, startServer, stateOf } from './server.mjs'

const servers = new Map()

const repositoryOf = (ctx) => {
  const root = rootOf(ctx)
  if (root) return root
  throw new CanvasError('no_repository', 'Open the canvas with repo set to the absolute path of the repository being built.')
}

const session = await joinSession({
  canvases: [
    createCanvas({
      id: 'harness-pipeline',
      displayName: 'Harness pipeline',
      description:
        "Live view of a harness-kit repository's progress: every slice under specs/ on the slice pipeline (align, Red, Green, review, tidy, acceptance, docs and verify), the current test cycle, review rounds, recent commits and pull requests with their checks. Open it for the repository being built.",
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Absolute path of the repository (or a folder inside it). Defaults to the session working directory.' },
        },
        additionalProperties: false,
      },
      actions: [
        {
          name: 'get_progress',
          description: 'Return the pipeline state the canvas shows: slices, their stage, cycles, review rounds, commits and pull requests.',
          handler: async (ctx) => {
            const entry = servers.get(ctx.instanceId)
            return stateOf(entry?.root ?? repositoryOf(ctx))
          },
        },
      ],
      open: async (ctx) => {
        const root = repositoryOf(ctx)
        let entry = servers.get(ctx.instanceId)
        if (!entry || entry.root !== root) {
          if (entry) await new Promise((done) => entry.server.close(() => done()))
          entry = await startServer(root)
          servers.set(ctx.instanceId, entry)
        }
        const state = await stateOf(root)
        const active = state.slices.find((slice) => slice.id === state.active)
        return {
          title: 'Harness pipeline',
          status: active ? `${active.id}: stage ${active.stage}` : `${state.totals.done}/${state.totals.slices} slices done`,
          url: entry.url,
        }
      },
      onClose: async (ctx) => {
        const entry = servers.get(ctx.instanceId)
        if (!entry) return
        servers.delete(ctx.instanceId)
        await new Promise((done) => entry.server.close(() => done()))
      },
    }),
  ],
})

const autoOpen = async () => {
  const root = autoOpenRoot(process.cwd())
  if (!root) return
  try {
    const open = session.openCanvases ?? (await session.rpc.canvas.listOpen()).openCanvases ?? []
    if (open.some((instance) => instance.canvasId === 'harness-pipeline')) return
    await session.rpc.canvas.open({ canvasId: 'harness-pipeline', instanceId: 'harness-pipeline', input: { repo: root } })
  } catch (error) {
    console.error(`harness-pipeline: auto-open failed: ${error?.message ?? error}`)
  }
}

autoOpen()
