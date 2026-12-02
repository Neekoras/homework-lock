// The one request that writes a study guide. It goes straight from the study page to Anthropic
// with the student's own key: no server of ours in between, nothing cached, nothing logged.
// The official SDK is used (vendored, since an extension cannot load node_modules) so streaming,
// timeouts and error types are its job, not ours.

import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError, AuthenticationError, PermissionDeniedError, RateLimitError } from '../vendor/anthropic-sdk.js'
import { DEFAULT_MODEL, GUIDE_SCHEMA } from './study.js'

// Room for about 30 questions with explanations, plus the model's thinking, which counts
// towards the same limit. The reply streams, so a high ceiling costs nothing unless it is used.
const MAX_TOKENS = 32000

// What went wrong, in the terms the page can explain to a student. The message never contains
// the key or anything from the request.
const MESSAGES = {
  key: 'Anthropic did not accept the key',
  busy: 'Claude is busy or rate limited',
  refused: 'Claude declined to write this guide',
  cutoff: 'The guide was cut off before it was finished',
  offline: 'Could not reach Anthropic',
  bad: 'The reply could not be used',
}

export class GuideError extends Error {
  /** @param {'key'|'busy'|'refused'|'cutoff'|'offline'|'bad'} kind */
  constructor(kind, status = null) {
    super(MESSAGES[kind] ?? MESSAGES.bad)
    this.name = 'GuideError'
    this.kind = kind
    this.status = status
  }
}

/**
 * The body of the request. Kept apart so a test can check it without a network.
 * Thinking is adaptive, the only setting all three models accept, and effort is set because the
 * models' own defaults differ. No sampling parameters: the current models reject them.
 */
export function guideRequest({ model, system, user }) {
  return {
    model: model || DEFAULT_MODEL,
    max_tokens: MAX_TOKENS,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: GUIDE_SCHEMA } },
    system,
    messages: [{ role: 'user', content: user }],
  }
}

// Errors that arrive inside an open stream have no HTTP status, only the API's error type.
const BUSY_TYPES = ['overloaded_error', 'rate_limit_error', 'api_error', 'timeout_error']
const KEY_TYPES = ['authentication_error', 'permission_error', 'billing_error']
const errorType = (error) => error?.error?.error?.type ?? error?.error?.type ?? error?.type ?? ''

/** Which kind of failure an SDK error is. Most specific first; unknown ones are 'bad'. */
export function errorKind(error) {
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) return 'key'
  if (error instanceof RateLimitError) return 'busy'
  if (error instanceof APIConnectionTimeoutError) return 'busy' // reached, but too slow to answer
  if (error instanceof APIConnectionError) return 'offline'
  if (error instanceof APIError) {
    if (error.status === 402 || KEY_TYPES.includes(errorType(error))) return 'key' // no credit left is fixed where the key is
    if (error.status === 408 || error.status >= 500 || BUSY_TYPES.includes(errorType(error))) return 'busy'
    return 'bad'
  }
  if (error instanceof TypeError) return 'offline' // what fetch itself throws with no connection
  return 'bad'
}

const isAbort = (error, signal) => Boolean(signal?.aborted) || error instanceof Anthropic.APIUserAbortError || error?.name === 'AbortError'

/** The guide object out of a finished message; throws the GuideError that says why there is none. */
export function readGuide(message) {
  // A refusal or a cut-off reply still has text, but it need not match the schema, so stop first.
  if (message?.stop_reason === 'refusal') throw new GuideError('refused')
  if (message?.stop_reason === 'max_tokens') throw new GuideError('cutoff')
  const reply = message?.content?.find((block) => block.type === 'text')?.text ?? ''
  try {
    const guide = JSON.parse(reply)
    if (guide && typeof guide === 'object') return guide
  } catch {
    // falls through
  }
  throw new GuideError('bad')
}

/**
 * Ask Claude for a guide and resolve with the raw object (run checkGuide on it).
 * `onProgress(charsSoFar)` is called as the reply streams in. Aborting `signal` cancels the
 * request and rejects with an AbortError; every other failure rejects with a GuideError.
 */
export async function makeGuide({ apiKey, model, system, user, onProgress, signal, fetchFn = fetch }) {
  if (!apiKey) throw new GuideError('key')
  // One retry: a second try often gets through a busy moment, a third just makes the student wait.
  const client = new Anthropic({ apiKey, fetch: (url, init) => fetchFn(url, init), dangerouslyAllowBrowser: true, maxRetries: 1 })
  try {
    const stream = client.messages.stream(guideRequest({ model, system, user }), { signal })
    if (onProgress) stream.on('text', (_delta, soFar) => onProgress(soFar.length))
    return readGuide(await stream.finalMessage())
  } catch (error) {
    if (error instanceof GuideError) throw error
    if (isAbort(error, signal)) throw new DOMException('The request was cancelled', 'AbortError')
    throw new GuideError(errorKind(error), error?.status ?? null)
  }
}
