import { Review } from '../study/Review'

/** Daily review across every study kit, interleaved. */
export function ReviewPage() {
  return (
    <main className="review-page">
      <h1>Today’s review</h1>
      <p className="muted">Cards from all your lectures, mixed together and scheduled right before you’d forget them.</p>
      <div className="panel">
        <Review />
      </div>
    </main>
  )
}
