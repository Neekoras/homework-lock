import { Review } from '../study/Review'

/** Daily review across every study kit, interleaved. */
export function ReviewPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div className="space-y-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Today’s review</h1>
        <p className="text-sm text-muted-foreground">Cards from all your lectures, mixed together and scheduled right before you’d forget them.</p>
      </div>
      <div className="rounded-xl border bg-background p-4">
        <Review />
      </div>
    </div>
  )
}
