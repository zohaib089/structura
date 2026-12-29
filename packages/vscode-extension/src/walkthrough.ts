import type * as vscode from 'vscode'
import { COMMANDS } from './commands.js'

export const WALKTHROUGH_ID = 'atlasmith.atlasmith#gettingStarted'
export const WALKTHROUGH_SHOWN_KEY = 'atlasmith.walkthroughShown'

export const WALKTHROUGH_CONTEXT = {
  scanCompleted: 'atlasmith.scanCompleted',
  projectGraphViewed: 'atlasmith.projectGraphViewed',
  healthExported: 'atlasmith.healthExported'
} as const

type WalkthroughContext = Pick<vscode.ExtensionContext, 'globalState'>

/** Progress is best-effort: it must never interrupt a scan or an export. */
export function markWalkthroughProgress(vs: typeof vscode, key: (typeof WALKTHROUGH_CONTEXT)[keyof typeof WALKTHROUGH_CONTEXT]): void {
  try {
    void Promise.resolve(vs.commands.executeCommand('setContext', key, true)).catch(() => {})
  } catch {
    // Ignore progress tracking failures.
  }
}

export async function openWalkthrough(vs: typeof vscode): Promise<void> {
  await vs.commands.executeCommand('workbench.action.openWalkthrough', WALKTHROUGH_ID)
}

function createFirstRun(vs: typeof vscode, context: WalkthroughContext) {
  let attempted = false
  let disposed = false

  async function showOnce(): Promise<void> {
    if (attempted || disposed) return
    attempted = true
    try {
      if (context.globalState.get<boolean>(WALKTHROUGH_SHOWN_KEY, false)) return
      // Save first so a failed attempt never causes the walkthrough to reopen.
      await context.globalState.update(WALKTHROUGH_SHOWN_KEY, true)
      if (disposed) return
      await openWalkthrough(vs)
    } catch {
      // A walkthrough failure must not prevent the extension from working.
    }
  }

  return {
    showOnce,
    async remember(): Promise<void> {
      attempted = true
      try {
        if (!context.globalState.get<boolean>(WALKTHROUGH_SHOWN_KEY, false)) {
          await context.globalState.update(WALKTHROUGH_SHOWN_KEY, true)
        }
      } catch {
        // The user can still use the open walkthrough.
      }
    },
    dispose(): void {
      disposed = true
    }
  }
}

/** Open the walkthrough the first time the extension runs, and never again. */
export async function showWalkthroughOnce(vs: typeof vscode, context: WalkthroughContext): Promise<void> {
  await createFirstRun(vs, context).showOnce()
}

export function registerWalkthrough(vs: typeof vscode, context: WalkthroughContext): vscode.Disposable[] {
  const firstRun = createFirstRun(vs, context)
  const command = vs.commands.registerCommand(COMMANDS.openWalkthrough, async () => {
    await firstRun.remember()
    await openWalkthrough(vs)
  })
  // Start after the caller has finished registering the rest of the extension.
  const timer = setTimeout(() => {
    void firstRun.showOnce()
  }, 0)
  return [
    command,
    {
      dispose() {
        clearTimeout(timer)
        firstRun.dispose()
      }
    }
  ]
}
