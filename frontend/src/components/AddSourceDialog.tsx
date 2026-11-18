import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { GenerationOptions } from '../api'
import { api } from '../api'
import { DEFAULT_OPTIONS, GenerationForm } from './GenerationForm'
import FileUpload from '@/components/arc/file-upload/file-upload'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'

const ACCEPT = 'audio/*,video/*,.pdf,.txt,.md,.markdown'

/** Add sources to a notebook: a link, files, or pasted text. */
export function AddSourceDialog({
  notebookId,
  open,
  onOpenChange,
  onAdded,
}: {
  notebookId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded: () => void
}) {
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [customize, setCustomize] = useState(false)
  const [options, setOptions] = useState<GenerationOptions>(DEFAULT_OPTIONS)

  useEffect(() => {
    if (open) api.settings().then((s) => setOptions(s.generation), () => undefined)
  }, [open])

  const chosen = customize ? options : undefined

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      onAdded()
      onOpenChange(false)
      setUrl('')
      setTitle('')
      setText('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a source</DialogTitle>
          <DialogDescription>Rewind reads it, writes a study kit, and makes it available to chat.</DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="link">
          <TabsList className="w-full">
            <TabsTrigger value="link">Link</TabsTrigger>
            <TabsTrigger value="upload">Upload</TabsTrigger>
            <TabsTrigger value="paste">Paste text</TabsTrigger>
          </TabsList>

          <TabsContent value="link">
            <form
              className="space-y-3 pt-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (url.trim()) void run(() => api.addLink(url.trim(), notebookId, chosen))
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="source-url">YouTube video or web page</Label>
                <Input id="source-url" type="url" required value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
                <p className="text-xs text-muted-foreground">
                  Videos with captions are ready in under a minute. Others are transcribed on your computer first.
                </p>
              </div>
              <Button type="submit" disabled={busy || !url.trim()}>
                {busy ? 'Adding…' : 'Add link'}
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="upload">
            <div className="arc-scope">
              <FileUpload
                accept={ACCEPT}
                multiple
                maxSize={2 * 1024 ** 3}
                label="Drop files here or choose them"
                description="Audio, video, PDF, text or Markdown. Recordings are transcribed on your computer."
                onUpload={async (file) => {
                  await api.addFile(file, notebookId, chosen)
                  onAdded()
                }}
              />
            </div>
          </TabsContent>

          <TabsContent value="paste">
            <form
              className="space-y-3 pt-2"
              onSubmit={(e) => {
                e.preventDefault()
                void run(() => api.addText(title.trim(), text, notebookId, chosen))
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="source-title">Title</Label>
                <Input id="source-title" required maxLength={200} value={title} placeholder="Week 3 class notes" onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="source-text">Text</Label>
                <Textarea
                  id="source-text"
                  required
                  rows={7}
                  minLength={20}
                  value={text}
                  placeholder="Paste your notes, an article, or a study guide"
                  onChange={(e) => setText(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={busy || !title.trim() || text.trim().length < 20}>
                {busy ? 'Adding…' : 'Add text'}
              </Button>
            </form>
          </TabsContent>
        </Tabs>

        {error && <p className="text-sm text-bad">{error}</p>}

        <div className="border-t pt-3">
          <button
            type="button"
            className="flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground"
            aria-expanded={customize}
            onClick={() => setCustomize((c) => !c)}
          >
            <ChevronDown className={`size-4 transition-transform ${customize ? '' : '-rotate-90'}`} />
            Customize the study kit
          </button>
          {customize && (
            <div className="pt-3">
              <GenerationForm value={options} onChange={setOptions} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
