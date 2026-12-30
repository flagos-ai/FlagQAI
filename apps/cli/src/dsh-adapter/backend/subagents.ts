import { teamProgress } from '../team-state.js'
import { workspaceReviewPath } from '../../channel/file-change-review.js'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { carrierKeyOf } from '@deepseek-ai/dsh-scope'
import type { SubagentsServiceView } from '../channel/subagent-projection.js'
import { readChildTranscriptPage, type ChildPersistenceSource, type ChildSessionsStore } from '../channel/subagent-transcript.js'
import type { DshTranslator } from './translate.js'
import { createNativeSubagentsCapability } from '#flagqai/harness-adapter/session-subagents'

/** Bind the host catalog, public persistence and carrier-scoped native events. */
export function createDshSubagentsCapability(ctx: Context, agent: Agent, createTranslator: () => DshTranslator) {
  const native = createNativeSubagentsCapability({
    agent, createTranslator, readChildTranscriptPage,
    service: () => ctx.get('subagents' as never) as SubagentsServiceView | undefined,
    lookupChild: id => (ctx.get('agents') as { get(id: string): { status?: string; session?: unknown; options?: { model?: string } } | undefined } | undefined)?.get(id),
    persistence: () => ctx.get('sessionPersistence') as ChildPersistenceSource | undefined,
    sessionsStore: () => ctx.get('sessions') as ChildSessionsStore | undefined,
    carrierKeyOf,
    onWrite: reserve => ctx.tools.guard(exec => {
      if (!exec.agent) return
      const args = exec.arguments as { file_path?: unknown; path?: unknown; command?: unknown } | null
      const path = exec.name === 'edit' || exec.name === 'write' ? args?.file_path
        : exec.name === 'str_replace_editor' && args?.command !== 'view' ? args?.path : undefined
      if (typeof path !== 'string' || !path.trim()) return
      if (!reserve(String(exec.agent.session.id), path))
        return 'Parallel file reservation unavailable. Wait for sibling tasks to finish and re-read the file before editing.'
    }),
    onSession: listener => ctx.on('session/event', listener),
    reviewPath: path => workspaceReviewPath(agent.session.header.cwd ?? process.cwd(), path),
    onStart: listener => ctx.on('subagent/start' as never, listener as never),
    onEnd: listener => ctx.on('subagent/end' as never, listener as never),
  })
  if (native.capability) Object.assign(native.capability, {
    team: () => teamProgress(String(agent.session.id)),
  })
  return native
}
