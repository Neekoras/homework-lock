import { useState } from 'react'
import type { ExportFormat } from '../api'
import { api } from '../api'

const INCLUDE = [
  { id: 'cards', label: 'Flashcards' },
  { id: 'cloze', label: 'Fill-in-the-blank' },
  { id: 'terms', label: 'Key terms' },
  { id: 'short', label: 'Written questions' },
]

const FORMATS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: 'anki', label: 'Anki deck (.apkg)', hint: 'Cards link back to the moment in the video' },
  { id: 'tsv', label: 'Quizlet / Knowt (.txt)', hint: 'Paste into Quizlet’s import box' },
  { id: 'csv', label: 'Spreadsheet (.csv)', hint: 'Front, back, type, timestamp, link' },
  { id: 'md', label: 'Notes (.md)', hint: 'For Obsidian, Notion or a doc' },
]

export function ExportMenu({ sourceId }: { sourceId: string }) {
  const [open, setOpen] = useState(false)
  const [include, setInclude] = useState(['cards', 'cloze', 'terms'])

  return (
    <div className="menu-wrap">
      <button type="button" className="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Export ▾
      </button>
      {open && (
        <div className="menu" role="dialog" aria-label="Export">
          <fieldset className="checks">
            <legend>Include</legend>
            {INCLUDE.map((i) => (
              <label key={i.id}>
                <input
                  type="checkbox"
                  checked={include.includes(i.id)}
                  onChange={(e) => setInclude(e.target.checked ? [...include, i.id] : include.filter((x) => x !== i.id))}
                />
                {i.label}
              </label>
            ))}
          </fieldset>
          <div className="menu-formats">
            {FORMATS.map((f) => (
              <a
                key={f.id}
                className={`menu-item ${!include.length && f.id !== 'md' ? 'is-disabled' : ''}`}
                href={api.exportUrl(sourceId, f.id, include)}
                download
                onClick={() => setOpen(false)}
              >
                <strong>{f.label}</strong>
                <span className="muted">{f.hint}</span>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
