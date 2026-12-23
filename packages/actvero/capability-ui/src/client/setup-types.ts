/** Public setup view. URLs and program locations are resolved by Main from the selected step. */
export interface SetupField {
  type: 'text' | 'password' | 'select'
  key: string
  label: string
  required: boolean
  help: string
  options: string[]
}

export type SetupStep = { title: string; description: string; help?: string } & (
  | { type: 'guide' | 'verify' | 'oauth' }
  | { type: 'native'; action: 'link-app' | 'connect' }
  | { type: 'install'; cli: string }
  | { type: 'form'; fields: SetupField[] }
)

export interface SetupTool {
  source: string
  name: string
  executable: string
  version: string
  optional: boolean
  supported: boolean
  installable: boolean
  platform: 'macos' | 'windows' | 'linux'
  arch: string
  install: 'download' | 'manual' | 'system' | 'managed' | 'package'
  detect: 'version' | 'presence'
  rule: 'minimum' | 'exact'
  upgrade: 'recommended' | 'required'
  manager?: 'npm' | 'pip' | 'brew'
  packageName?: string
  guide: string
  host?: string
  checksum?: string
  help?: string
}

export interface SetupView {
  methods: { title: string; steps: SetupStep[] }[]
  tools: SetupTool[]
  connector?: string
  fingerprint: string
}

export type Operation = 'check' | 'install' | 'help' | 'toolHelp' | 'verify' | 'connector'
export type SetupOperation = { session: string } & (
  | { operation: 'cancel' }
  | ({ fingerprint: string; method: number } & (
    | { operation: Operation | 'stop'; step: number; confirmed?: true }
    | { operation: 'finish'; values: Record<string, string>; skipped: string[]; review?: string }
  ))
)

export interface SetupResult {
  status: 'ready' | 'recommended' | 'missing' | 'unsupported' | 'wrongVersion' | 'managerMissing' |
    'failed' | 'checksum' | 'cancelled' | 'unreadable' | 'downloadFailed' | 'extractFailed' |
    'connectorMissing' | 'disconnected' | 'mcpPending' | 'opened'
  version?: string
  account?: string
}
