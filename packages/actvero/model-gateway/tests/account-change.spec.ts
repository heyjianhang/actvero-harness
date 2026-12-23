import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as gateway from '../src/index.ts'

it('restarts a catalog read after the desktop account becomes available', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const provider = 'actvero-platform'
  const resource = 'llm:11111111-1111-4111-8111-111111111111'
  const tokenEndpoint = 'https://platform.example/api/llm/v1'
  let signedIn = false
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    expect(String(input)).toBe(`${tokenEndpoint}/models?page=1`)
    return Response.json({ data: [{ id: 'flash', name: 'DeepSeek Flash', resource, operations: [{ kind: 'chat' }] }] })
  })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const originalSend = Object.getOwnPropertyDescriptor(process, 'send')
  onTestFinished(() => {
    if (originalSend) Object.defineProperty(process, 'send', originalSend)
    else Reflect.deleteProperty(process, 'send')
  })
  Object.defineProperty(process, 'send', { configurable: true, writable: true,
    value: (request: { type: string; id: string }) => {
      expect(request.type).toBe('actvero:llm:request')
      process.emit('message', { type: 'actvero:llm:result', id: request.id,
        ...(signedIn ? { value: { access_token: 'catalog-token', token_type: 'Bearer', resource: 'llm:catalog',
          endpoint: tokenEndpoint, expires_in: 60 } } : { error: 'reauthentication_required' }) }, undefined)
      return true
    } })
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(gateway, {})
  await expect(ctx.llm.listModels(provider)).rejects.toThrow('reauthentication_required')
  let reloaded: ReturnType<typeof ctx.llm.listModels> | undefined
  const stop = ctx.on('llm/adapters-updated', () => {
    reloaded = ctx.llm.listModels(provider)
  })
  onTestFinished(() => { stop() })
  signedIn = true
  process.emit('message', { type: 'actvero:llm:changed' }, undefined)
  expect(reloaded).toBeDefined()
  await expect(reloaded).resolves.toMatchObject([{ id: 'flash', name: 'DeepSeek Flash' }])
})

it('keeps AMS model capabilities explicit and rejects an interrupted stream without replaying it', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const provider = 'actvero-platform'
  const model = 'ams-' + 'a'.repeat(64)
  const originalSend = Object.getOwnPropertyDescriptor(process, 'send')
  onTestFinished(() => {
    if (originalSend) Object.defineProperty(process, 'send', originalSend)
    else Reflect.deleteProperty(process, 'send')
  })
  let chats = 0
  Object.defineProperty(process, 'send', { configurable: true, writable: true,
    value: ({ id,action }: { id:string; action:string }) => {
      if (action === 'resource-token') {
        process.emit('message', { type:'actvero:llm:result',id, value:{ kind:'ams',models:[
          { id:model,name:'DeepSeek V4 Pro' }, { id:'ams-'+'b'.repeat(64),name:'Analysis',
            capabilities:{ reasoning_effort_levels:['low','high','max'],max_input_tokens:8192,max_output_tokens:393216,vision:true } },
        ] } }, undefined)
      } else if (action === 'chat') {
        chats++
        if (chats > 1) {
          process.emit('message', { type:'actvero:llm:result',id,error:chats === 2 ? 'harness_plan' : 'harness_tpm' }, undefined)
          return true
        }
        process.emit('message', { type:'actvero:llm:chunk',id,
          chunk:'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n' }, undefined)
        process.emit('message', { type:'actvero:llm:result',id,value:null }, undefined)
      }
      return true
    } })
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(gateway, {})
  const basic = await ctx.llm.resolveModelInfo(provider, model)
  const analysis = await ctx.llm.resolveModelInfo(provider, 'ams-' + 'b'.repeat(64))
  expect(basic.reasoning).toBeUndefined()
  expect(analysis).toMatchObject({ context:{ contextWindow:8192 },reasoning:{ efforts:[{ id:'low' },{ id:'high' },{ id:'max' }] } })
  expect(analysis.inputModalities).toContain('image')
  expect(analysis.defaultMaxTokens).toBeUndefined()
  const stream = ctx.llm.stream({ provider,model,messages:[] })
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  expect(chunks.at(-1)).toMatchObject({
    type: 'finish', reason: { kind: 'error', failure: { code: 'INVALID_RESPONSE', message: expect.stringContaining('响应不完整') } },
  })
  expect(chats).toBe(1)
  for (const [code, hint] of [['MODEL_UNAVAILABLE', '预算方案'], ['PROVIDER_ERROR', 'TPM']] as const) {
    const failed = []
    for await (const chunk of ctx.llm.stream({ provider,model,messages:[] })) failed.push(chunk)
    expect(failed.at(-1)).toMatchObject({
      type:'finish',reason:{ kind:'error',failure:{ code,message:expect.stringContaining(hint) } },
    })
  }
  expect(chats).toBe(3)
})
