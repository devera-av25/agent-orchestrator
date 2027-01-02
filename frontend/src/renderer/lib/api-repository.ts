export type RepositoryMode = "chat" | "read" | "edit" | "execute";
export type RepositoryOptions = { mode?: RepositoryMode; paths?: string; python?: boolean; reviewer?: string; reviewerProvider?: string };
export function apiRepositoryRequest(task: string, options: RepositoryOptions): string | undefined {
  const text = task.trim();
  if (!text) return undefined;
  if (!options.mode || options.mode === "chat") return text;
  const files = (options.paths ?? "").split("\n").map(p => p.trim()).filter(Boolean);
  if (!files.length || files.length > 4 || new Set(files).size !== files.length || files.some(p => p.length > 240 || /[\\:\r\t\x00]/.test(p) || p.split("/").some(part => !part || part.startsWith(".")))) return undefined;
  const grant = {mode: options.mode, files, ...(options.mode === "execute" ? {
    checks: options.python ? ["git-diff-check", "python-unittest"] : ["git-diff-check"],
    ...(options.reviewer ? {reviewerId: options.reviewer, ...(options.reviewerProvider ? {reviewerProvider: options.reviewerProvider} : {})} : {})
  } : {})};
  return "/repo " + JSON.stringify(grant) + "\n" + text;
}

export const repositoryAuditMarker = "\n\nRepository execution (repository unchanged):\n\x60\x60\x60json\n";
export function splitRepositoryResponse(response: string, authority?: string): {text: string; audit?: string; gate?: string; workspace?: string; patch?: string} {
  const index = response.lastIndexOf(repositoryAuditMarker);
  if (!authority || !/^[a-f0-9]{64}$/.test(authority) || index < 0 || !response.endsWith("\n\x60\x60\x60")) return {text: response};
  const audit = response.slice(index + repositoryAuditMarker.length, -4);
  try {
    const value = JSON.parse(audit);
    if (!value || typeof value.commit !== "string") return {text:response};
    return {text:response.slice(0,index), audit, gate:typeof value.reviewGate==="string"?value.reviewGate:undefined, workspace:typeof value.workspace==="string"?value.workspace:undefined, patch:typeof value.patch==="string"?value.patch:undefined};
  } catch { return {text:response}; }
}

// English fallback until these strings are localized in the desktop catalogs.
export const repositoryLabels: Record<string,string> = {
  "team.apiRepoAccess": "Repository access",
  "team.apiRepo.chat": "Chat only",
  "team.apiRepo.read": "Read approved files",
  "team.apiRepo.edit": "Propose changes",
  "team.apiRepo.execute": "Isolated execution",
  "team.apiRepoPaths": "Approved tracked paths (1–4, one per line)",
  "team.apiRepoHelp": "Approved file contents are sent to the API provider. Execution writes only an isolated copy and always runs Git diff check. Optional review allows up to 4 agent stages (16 API completions); charges apply. No merge or arbitrary terminal.",
  "team.apiRepoPython": "Run sandboxed Python unittest (if available)",
  "team.apiRepoReviewer": "Independent reviewer (optional)",
  "team.apiRepoNoReview": "No reviewer",
  "team.apiRepoReviewProvider": "Reviewer API provider",
  "team.apiRepoSameProvider": "Same as implementation",
  "team.apiRepoAudit": "Repository execution details"
};
