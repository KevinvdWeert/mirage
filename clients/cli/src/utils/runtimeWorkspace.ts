/** Local file access and server filesystem namespaces may have different mounts. */
export function runtimeWorkspace(): string {
  return process.env.MIRAGE_RUNTIME_WORKSPACE_PATH ?? process.env.MIRAGE_WORKSPACE_PATH ?? "/workspace";
}
export function acceptsRuntimeWorkspace(path: string): boolean {
  const engagement = process.env.MIRAGE_ENGAGEMENT;
  if (process.env.MIRAGE_WEB_TERMINAL === "true" && engagement &&
      process.env.MIRAGE_RUNTIME_ENGAGEMENT === engagement) {
    // Preserve existing web checkpoints without moving their files or rewriting state.
    return path === "/workspace" || path === `/workspace/${engagement}`;
  }
  return path === runtimeWorkspace();
}
