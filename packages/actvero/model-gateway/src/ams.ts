import { randomUUID } from 'node:crypto'
import { LlmError } from '@deepseek-ai/dsh-llm'

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
}

const supported = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

/**
 * Convert the Main projection into chat operations, preserving the order selected by AMS.
 * @param raw Untrusted reply from the desktop.
 * @returns Undefined for the previous platform's catalog-token response.
 */
export function amsCatalog(raw: unknown) {
  const value = record(raw)
  if (value?.kind !== 'ams') return
  if (!Array.isArray(value.models)) throw new LlmError('企业模型目录响应无效', 'INVALID_RESPONSE')
  return value.models.map((item) => {
    const row = record(item)
    if (!row || typeof row.id !== 'string' || !/^ams-[a-f0-9]{64}$/.test(row.id) || typeof row.name !== 'string')
      throw new LlmError('企业模型信息无效', 'INVALID_RESPONSE')
    const caps = record(row.capabilities)
    const levels = caps?.reasoning_effort_levels
    const efforts = Array.isArray(levels)
      ? levels.filter((id): id is string => typeof id === 'string' && supported.has(id))
      : []
    return {
      id: row.id,
      name: row.name,
      resource: 'ams',
      description: typeof row.description === 'string' ? row.description : '',
      operations: [
        {
          kind: 'chat',
          endpoint: { stream: true },
          context_window: caps?.max_input_tokens,
          max_output: caps?.max_output_tokens,
          input_modalities: caps?.vision === true ? ['text', 'image'] : ['text'],
          capabilities: { structured_output: caps?.structured_output },
          reasoning_options: [{ type: 'effort', values: efforts }],
        },
      ],
    }
  })
}

function problem(code: string) {
  switch (code) {
    case 'invalid_grant':
    case 'http_401':
    case 'harness_access':
      return new LlmError('企业登录已失效，请重新登录或联系管理员。', 'MODEL_UNAVAILABLE')
    case 'harness_model':
    case 'http_403':
      return new LlmError('当前账号没有该模型的使用权限，请重新选择。', 'MODEL_UNAVAILABLE')
    case 'harness_plan':
      return new LlmError('当前账号尚未分配预算方案，请联系管理员。', 'MODEL_UNAVAILABLE')
    case 'harness_tpm':
      return new LlmError('超过每分钟 Token 限额（TPM）。请稍后重试，或缩短上下文。', 'PROVIDER_ERROR')
    case 'harness_rpm':
      return new LlmError('超过每分钟请求限额（RPM），请稍后重试。', 'PROVIDER_ERROR')
    case 'harness_limit':
    case 'http_429':
      return new LlmError('企业网关限制了本次请求，请检查剩余预算、TPM 和 RPM。', 'PROVIDER_ERROR')
    case 'harness_size':
    case 'http_413':
      return new LlmError('请求超过 6 MB，请减少附件或缩短对话。', 'UNSUPPORTED_CONTENT')
    case 'harness_gateway':
      return new LlmError('企业网关尚未就绪，请联系管理员。', 'MODEL_UNAVAILABLE')
    case 'http_422':
    case 'http_400':
      return new LlmError('企业网关不支持本次请求的内容或参数。', 'UNSUPPORTED_CONTENT')
    default:
      return new LlmError('企业模型连接中断，请确认用量后再试。', 'INVALID_RESPONSE')
  }
}

/** Multiplex cancellable SSE streams over the existing private desktop Host pipe. */
export class AmsStreams {
  private readonly active = new Map<
    string,
    {
      chunk(text: string): void
      end(error?: Error, cancel?: boolean): void
    }
  >()

  receive(value: Record<string, unknown>) {
    if (typeof value.id !== 'string') return false
    const stream = this.active.get(value.id)
    if (!stream) return false
    if (value.type === 'actvero:llm:chunk' && typeof value.chunk === 'string') stream.chunk(value.chunk)
    else if (value.type === 'actvero:llm:result')
      stream.end(typeof value.error === 'string' ? problem(value.error) : undefined)
    return true
  }

  open(body: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (Buffer.byteLength(body) > 6 * 1024 * 1024) throw problem('harness_size')
    const id = randomUUID()
    const encoder = new TextEncoder()
    const active = this.active
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        const abort = () => end(new LlmError('企业模型请求已取消', 'ABORTED'), true)
        const timer = setTimeout(() => end(problem('timeout'), true), 610_000)
        timer.unref()
        function end(error?: Error, cancel = false) {
          if (!active.delete(id)) return
          clearTimeout(timer)
          signal?.removeEventListener('abort', abort)
          if (error) controller.error(error)
          else if (!cancel) controller.close()
          if (cancel && process.connected) process.send?.({ type: 'actvero:llm:cancel', id }, () => undefined)
        }
        active.set(id, { chunk: text => controller.enqueue(encoder.encode(text)), end })
        signal?.addEventListener('abort', abort, { once: true })
        if (!process.send) {
          end(problem('unavailable'))
          return
        }
        try {
          process.send({ type: 'actvero:llm:request', id, action: 'chat', input: { body } }, (error) => {
            if (error) end(problem('unavailable'))
          })
        } catch {
          end(problem('unavailable'))
        }
      },
      cancel() {
        active.get(id)?.end(undefined, true)
      },
    })
  }

  dispose() {
    for (const stream of this.active.values()) stream.end(new LlmError('企业模型请求已取消', 'ABORTED'), true)
  }
}
