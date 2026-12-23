import type {} from '@deepseek-ai/dsh-client-ui-connector-account'
import type { Context } from '@deepseek-ai/cordis'
import type { SkillDefinition, SkillProviderControl } from '@deepseek-ai/dsh-skill'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
async function connectorStatus(ctx: Context, name: string) {
  const registry = ctx.get('connectorAccounts')
  if (registry) {
    for await (const snapshot of registry.watch(AbortSignal.timeout(10000))) {
      const entry = snapshot.accounts.find(row => row.packageName === '@deepseek-ai/dsh-' + name)
      if (!entry) break
      if (entry.display.phase === 'checking') continue
      const connected = entry.display.phase === 'connected'
      const linked = connected || (name === 'feishu' && entry.display.phase === 'disconnected' && entry.display.connect?.operation === 'sign-in')
      return { account: entry.key, connected, linked }
    }
  }
  return { connected: false, linked: false }
}

export const name='actvero-skills'
export const inject=['skills']
export function apply(ctx:Context){
  if(!process.send)return
  let disposed=false,control:SkillProviderControl
  const pending=new Map<string,{ resolve(value:unknown):void;reject(error:Error):void;timer:NodeJS.Timeout }>()
  const request=<T>(action:string,input:unknown={}):Promise<T>=>new Promise((resolve,reject)=>{
    if(disposed){reject(new Error('provider_disposed'));return}
    const id=randomUUID(),timer=setTimeout(()=>{pending.delete(id);reject(new Error('skills_host_timeout'))},15000)
    pending.set(id,{ resolve:value=>resolve(value as T),reject,timer });process.send?.({ type:'actvero:skills:request',id,action,input })
  })
  const off=ctx.skills.registerProvider((c)=>{control=c;return {
    name:'actvero-skills',
    async list(options){
      // This provider is an optional overlay on DSH's native registry. A
      // deleted package or a host restart must not make the whole Session
      // skill catalog fail; retrying the overlay will happen on the next
      // catalog refresh.
      let rows:{ id:string;name:string;description:string;versionId:string;invocation:{ modelInvocable:boolean;userInvocable:boolean } }[]
      try { rows=await request<typeof rows>('list') } catch { return [] }
      options.signal?.throwIfAborted()
      return rows.map(row=>({ name:row.name,description:row.description,source:'actvero',provider:'actvero-skills',rank:250,locator:{ id:row.id,versionId:row.versionId },invocation:row.invocation }))
    },
    async get(candidate,options){let value:SkillDefinition|undefined;try{value=await request<SkillDefinition|undefined>('get',candidate.locator)}catch{return undefined}options.signal?.throwIfAborted();return value},
  }})
  const receive=(raw:unknown)=>{
    const m=raw as { type?:string;id?:string;value?:unknown;error?:string;name?:string;skillId?:string;connector?:string }
    if (m?.type === 'actvero:skills:result' && m.id) {
      const item = pending.get(m.id)
      if (!item) return
      pending.delete(m.id)
      clearTimeout(item.timer)
      if (m.error) item.reject(new Error(m.error))
      else item.resolve(m.value)
    }
    if(m?.type==='actvero:skills:changed')control.invalidate()
    if(m?.type==='actvero:skills:sync'&&m.id){
      const respond=(error?:string)=>process.send?.({ type:'actvero:skills:synced',id:m.id,error })
      if (m.connector) {
        void connectorStatus(ctx, m.connector).then((value) => {
          process.send?.({ type: 'actvero:skills:synced', id: m.id, value })
        }, () => respond('connector_unavailable'))
        return
      }
      control.invalidate()
      void (async()=>{
        if(m.name){const catalog=await ctx.skills.list({ cwd:process.cwd() });const existing=catalog.find(s=>s.name===m.name);const own=await request<{ name:string;id:string }[]>('list');if((existing&&existing.provider!=='actvero-skills')||own.some(s=>s.name===m.name&&s.id!==m.skillId))throw new Error('skill_name_conflict')}
        else {
          // A refresh after uninstall/disable is best-effort. The durable
          // local state is already authoritative; a stale Host or a session
          // being torn down must not roll the user's deletion back.
          try { const rows=await request<{ name:string;id:string;versionId:string }[]>('list');for(const row of rows){const skill=await ctx.skills.get(row.name,{ cwd:process.cwd() });if(!skill||skill.provider!=='actvero-skills')throw new Error('skill_name_conflict')} } catch { /* retry on the next invalidation */ }
        }
        respond()
      })().catch(e=>respond(e.message==='skill_name_conflict'?'skill_name_conflict':'skill_registration_failed'))
    }
  }
  ctx.inject(['tools'], (child) => {
    const installTool: ToolDefinition = {
      name: 'install_local_skill',
      description: 'Validate and install a local skill directory, SKILL.md, or .zip archive into Actvero Harness My skills so it immediately appears in the Skills market and / menu.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Workspace-relative or absolute path to the skill directory, SKILL.md file, or .zip package.',
          },
          replace: {
            type: 'boolean',
            description: 'Set true to update an existing local skill with the same name.',
          },
        },
        required: ['path'],
        additionalProperties: false,
      },
      timeoutMs: 30000,
      output: {
        schema: {},
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        const input = (args ?? {}) as { path?: unknown; replace?: unknown }
        if (typeof input.path !== 'string' || !input.path.trim()) throw new Error('invalid_input')
        const base = exec.agent?.session.header.cwd || process.cwd()
        const resolved = isAbsolute(input.path) ? input.path : resolve(base, input.path)
        const installed = await request<{ id: string; name: string; description: string; updated: boolean }>(
          'install-path',
          { path: resolved, replace: input.replace === true },
        )
        control?.invalidate()
        return {
          installed: true,
          ...installed,
          invocation: '/' + installed.name,
        }
      },
    }
    child.effect(() => child.tools.register(installTool), 'actvero-skills: install_local_skill tool')
  })
  ctx.effect(()=>{process.on('message',receive);return()=>{disposed=true;off();process.off('message',receive);for(const item of pending.values()){clearTimeout(item.timer);item.reject(new Error('provider_disposed'))}pending.clear()}})
}
