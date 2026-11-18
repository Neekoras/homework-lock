import { useState } from 'react'
import { ChevronDown, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline">
          Export
          <ChevronDown className="size-4 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Export" className="w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Include</DropdownMenuLabel>
          {INCLUDE.map((i) => (
            <DropdownMenuCheckboxItem
              key={i.id}
              checked={include.includes(i.id)}
              onCheckedChange={(checked) => setInclude(checked ? [...include, i.id] : include.filter((x) => x !== i.id))}
              // Keep the menu open so several boxes can be ticked before picking a format.
              onSelect={(e) => e.preventDefault()}
            >
              {i.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Download as</DropdownMenuLabel>
          {FORMATS.map((f) => (
            <DropdownMenuItem key={f.id} asChild disabled={!include.length && f.id !== 'md'} className="items-start gap-2 py-1.5">
              <a href={api.exportUrl(sourceId, f.id, include)} download>
                <Download className="mt-0.5 size-4 text-muted-foreground" />
                <span className="grid min-w-0 gap-0.5">
                  <span className="font-medium">{f.label}</span>
                  <span className="text-xs text-muted-foreground">{f.hint}</span>
                </span>
              </a>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
