import { useState } from 'react'
import { api } from '../api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** Connect Canvas with the school's address and a personal access token. */
export function ConnectCanvasDialog({
  open,
  onOpenChange,
  onConnected,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConnected: () => void
}) {
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError(null)
            try {
              await api.connectCanvas(url, token)
              setToken('')
              onConnected()
              onOpenChange(false)
            } catch (err) {
              setError((err as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Connect Canvas</DialogTitle>
            <DialogDescription>See what’s due across your classes, next to the tools to study for it.</DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="canvas-url">Your school’s Canvas address</Label>
            <Input
              id="canvas-url"
              required
              value={url}
              placeholder="school.instructure.com"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setUrl(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Paste the address you see when Canvas is open. A login or course link works too.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="canvas-token">Access token</Label>
            <Input
              id="canvas-token"
              type="password"
              required
              value={token}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setToken(e.target.value)}
            />
            <ol className="list-decimal space-y-0.5 pl-5 text-xs text-muted-foreground">
              <li>In Canvas, open Account, then Settings.</li>
              <li>Under Approved Integrations, choose New Access Token.</li>
              <li>Name it “Rewind”, generate it, and paste it here.</li>
            </ol>
          </div>

          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            The token is saved only on this computer and is only ever sent to your school’s Canvas. Rewind reads your name, classes and
            due dates; it never submits or changes anything. You can delete the token in Canvas at any time.
          </p>

          {error && <p className="text-sm text-bad">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !url.trim() || !token.trim()}>
              {busy ? 'Connecting…' : 'Connect Canvas'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
