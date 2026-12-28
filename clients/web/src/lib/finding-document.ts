import * as yaml from "js-yaml";

// Flat-scalar frontmatter, matching the finding-protocol template's
// `key: value` lines. Nested YAML (e.g. evidence_manifest) isn't needed by
// this projection, so any list/map value is dropped rather than parsed.
// A real YAML parser (not a hand-rolled line regex) is required even for
// scalars: free-text fields like `verification_rationale` legitimately use
// block literal/folded scalars (`|`, `>`) and quoted escapes, both of which
// a `^key:\s*(.*)$` regex silently mishandles — it captures an empty value
// for a block scalar's header line (dropping the field) and leaves quote/
// backslash escapes in double- or single-quoted values un-decoded.
export function parseFrontmatter(content: string): { metadata: Record<string, string>; body: string } {
  const lines = content.split("\n");
  if (lines[0]?.trim() !== "---") {
    return { metadata: {}, body: content };
  }
  const end = lines.findIndex((line, i) => i > 0 && /^---[ \t\r]*$/.test(line));
  if (end === -1) {
    return { metadata: {}, body: content };
  }
  const metadata: Record<string, string> = {};
  try {
    const parsed: unknown = yaml.load(lines.slice(1, end).join("\n"));
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        // Type validation: only flat scalars are projected here. A list/map/
        // date value means the document needs real structured parsing
        // (evidence_manifest etc.), which is check_finding_report's job, not
        // this read-only projection's.
        if (typeof value === "string") {
          if (value) metadata[key] = value;
        } else if (typeof value === "number" || typeof value === "boolean") {
          metadata[key] = String(value);
        }
      }
    }
  } catch {
    // Malformed YAML: fall back to no metadata rather than failing the
    // whole findings listing over one bad file.
  }
  return { metadata, body: lines.slice(end + 1).join("\n") };
}

/** Drafts are named after their severity, so the document type decides. */
export function isFindingDocument(filename: string, content: string): boolean {
  return filename.endsWith(".md") && (filename.startsWith("FIND-") || parseFrontmatter(content).metadata.document_type === "finding");
}
