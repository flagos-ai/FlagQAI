export function installedPaths(): { root: string; quantumExecutable: string }
export function inspectInstalledRuntime(): Promise<{root: string; quantumReady: boolean; quantumExecutable: string}>
export function ensureQuantumServer(): Promise<string>
