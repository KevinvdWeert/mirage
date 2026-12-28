export interface SearchEntry { key: string; group: string; title: string; detail?: string; /** Searched, but only shown around a match. */ text?: string }
export interface SearchHit { entry: SearchEntry; excerpt?: string }

const PER_GROUP = 6;
const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function excerpt(text: string, word: string): string {
  const line = text.replace(/\s+/g, " ");
  const at = Math.max(0, plain(line).indexOf(word));
  const from = Math.max(0, at - 40);
  return `${from > 0 ? "…" : ""}${line.slice(from, at + 90).trim()}${at + 90 < line.length ? "…" : ""}`;
}

/** Entries that contain every word, grouped, with matches in the title first. */
export function search(entries: SearchEntry[], query: string): SearchHit[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const hits = entries.flatMap((entry, index) => {
    const title = plain(entry.title), detail = plain(entry.detail ?? ""), text = plain(entry.text ?? "");
    if (!words.every((word) => title.includes(word) || detail.includes(word) || text.includes(word))) return [];
    const hidden = words.find((word) => !title.includes(word) && !detail.includes(word));
    const score = hidden ? 2 : words.some((word) => !title.includes(word)) ? 1 : 0;
    return [{ entry, score, index, ...(hidden && entry.text && { excerpt: excerpt(entry.text, hidden) }) }];
  });
  const groups = [...new Set(entries.map((entry) => entry.group))];
  return groups.flatMap((group) => hits.filter((hit) => hit.entry.group === group).sort((a, b) => a.score - b.score || a.index - b.index).slice(0, PER_GROUP))
    .map(({ entry, excerpt: found }) => ({ entry, ...(found && { excerpt: found }) }));
}
