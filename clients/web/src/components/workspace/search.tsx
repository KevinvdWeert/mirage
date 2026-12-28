"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search as SearchIcon } from "lucide-react";
import { search, type SearchEntry } from "@/lib/search";

/** Ctrl+F: find anything in this workspace. */
export function Search({ entries, onChoose, onClose }: { entries: SearchEntry[]; onChoose: (key: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const hits = useMemo(() => search(entries, query), [entries, query]);
  const current = Math.min(at, hits.length - 1);

  // A modal dialog keeps the focus inside and gives it back when it closes.
  useEffect(() => { const box = dialog.current; box?.showModal(); return () => box?.close(); }, []);
  useEffect(() => { dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [current, hits]);

  function press(event: React.KeyboardEvent) {
    if (event.key === "Enter" && !event.nativeEvent.isComposing && hits[current]) { event.preventDefault(); onChoose(hits[current].entry.key); }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step || !hits.length) return;
    event.preventDefault();
    setAt((current + step + hits.length) % hits.length);
  }

  return (
    <dialog ref={dialog} className="ws-search" aria-label="Search" onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div>
        <label><SearchIcon size={17} aria-hidden />
          <input autoFocus type="text" role="combobox" aria-expanded aria-controls="ws-search-hits" aria-activedescendant={hits.length ? `ws-hit-${current}` : undefined} aria-label="Search this workspace"
            placeholder="Search objectives, findings, files and conversations" value={query} onChange={(event) => { setQuery(event.target.value); setAt(0); }} onKeyDown={press} />
        </label>
        <div id="ws-search-hits" className="ws-search-hits" role="listbox" aria-label="Results">
          {hits.length === 0 && <p className="ws-empty">Nothing found</p>}
          {hits.map(({ entry, excerpt }, index) => (
            <div key={entry.key}>
              {entry.group !== hits[index - 1]?.entry.group && <span className="ws-eyebrow" aria-hidden>{entry.group}</span>}
              <button type="button" id={`ws-hit-${index}`} role="option" aria-selected={index === current} tabIndex={-1} onMouseMove={() => { if (index !== current) setAt(index); }} onClick={() => onChoose(entry.key)}>
                <span>{entry.title}</span>{(excerpt ?? entry.detail) && <small>{excerpt ?? entry.detail}</small>}
              </button>
            </div>
          ))}
        </div>
      </div>
    </dialog>
  );
}
