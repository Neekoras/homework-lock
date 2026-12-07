// The requests behind study guides: the one that writes a guide, and the small ones around it
// (checking its answer key, marking a typed answer, explaining a question). They go straight from
// the study page to Anthropic with the student's own key: no server of ours in between, nothing
// cached, nothing logged.
// The official SDK is used (vendored, since an extension cannot load node_modules) so streaming,
// timeouts and error types are its job, not ours.

import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError, AuthenticationError, PermissionDeniedError, RateLimitError } from '../vendor/anthropic-sdk.js'
import { CHECK_SCHEMA, DEFAULT_MODEL, GUIDE_SCHEMA, MARK_SCHEMA, helperModel } from './study.js'

// Room for about 30 questions with explanations, plus the model's thinking, which counts
// towards the same limit. The reply streams, so a high ceiling costs nothing unless it is used.
const MAX_TOKENS = 32000
// The small jobs write little, but thinking counts towards the limit too, so each keeps generous room.
const CHECK_TOKENS = 16000 // one short entry per choice question, after reading the same material as the guide
const MARK_TOKENS = 8000
const EXPLAIN_TOKENS = 8000
// Marking a typed answer is a quick yes or no, so it always goes to the fastest, cheapest model.
export const MARK_MODEL = 'claude-haiku-5-5'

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
export function guideRequest({ model, system, user, content }) {
  return {
    model: model || DEFAULT_MODEL,
    max_tokens: MAX_TOKENS,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: GUIDE_SCHEMA } },
    system,
    messages: [{ role: 'user', content: Array.isArray(content) && content.length ? content : user }],
  }
}

// The small requests run at effort 'low': they are short, well defined jobs, and the student is
// waiting. Thinking stays adaptive (Sonnet 5.5 and Haiku 5.5 both accept it; neither accepts a
// budget), and no citations, which structured output rejects.
const smallRequest = ({ model, maxTokens, system, content, schema }) => ({
  model,
  max_tokens: maxTokens,
  thinking: { type: 'adaptive' },
  output_config: schema ? { effort: 'low', format: { type: 'json_schema', schema } } : { effort: 'low' },
  system,
  messages: [{ role: 'user', content }],
})

/** The check pass: the guide's choice questions answered blind by the helper model. */
export function checkRequest({ model, system, content }) {
  return smallRequest({ model: helperModel(model || DEFAULT_MODEL), maxTokens: CHECK_TOKENS, system, content, schema: CHECK_SCHEMA })
}

/** Marking one typed answer, always on Haiku. */
export function markRequest({ system, user }) {
  return smallRequest({ model: MARK_MODEL, maxTokens: MARK_TOKENS, system, content: user, schema: MARK_SCHEMA })
}

/** "Explain more": plain text from the helper model. */
export function explainRequest({ model, system, user }) {
  return smallRequest({ model: helperModel(model || DEFAULT_MODEL), maxTokens: EXPLAIN_TOKENS, system, content: user })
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

/** The text of a finished message, after the stop reasons that make it unusable. */
function replyText(message) {
  // A refusal or a cut-off reply still has text, but it need not match the schema, so stop first.
  if (message?.stop_reason === 'refusal') throw new GuideError('refused')
  if (message?.stop_reason === 'max_tokens') throw new GuideError('cutoff')
  return (message?.content ?? []).filter((block) => block.type === 'text').map((block) => block.text).join('')
}

/** The guide object out of a finished message; throws the GuideError that says why there is none. */
export function readGuide(message) {
  const reply = replyText(message)
  try {
    const guide = JSON.parse(reply)
    if (guide && typeof guide === 'object') return guide
  } catch {
    // falls through
  }
  throw new GuideError('bad')
}

/**
 * Send one streamed request and resolve with the finished message. `onText(textSoFar)` is called
 * as text arrives. Aborting `signal` rejects with an AbortError; every other failure with a GuideError.
 */
async function send({ apiKey, body, onText, signal, fetchFn = fetch }) {
  if (!apiKey) throw new GuideError('key')
  // One retry: a second try often gets through a busy moment, a third just makes the student wait.
  const client = new Anthropic({ apiKey, fetch: (url, init) => fetchFn(url, init), dangerouslyAllowBrowser: true, maxRetries: 1 })
  try {
    const stream = client.messages.stream(body, { signal })
    if (onText) stream.on('text', (_delta, soFar) => onText(soFar))
    return await stream.finalMessage()
  } catch (error) {
    if (isAbort(error, signal)) throw new DOMException('The request was cancelled', 'AbortError')
    throw new GuideError(errorKind(error), error?.status ?? null)
  }
}

/** The JSON object out of a structured reply, or a GuideError('bad'). */
function readJson(message) {
  const reply = replyText(message)
  try {
    const value = JSON.parse(reply)
    if (value && typeof value === 'object') return value
  } catch {
    // falls through
  }
  throw new GuideError('bad')
}

/**
 * Ask Claude for a guide and resolve with the raw object (run checkGuide on it). `content` (the
 * array from buildPrompt, with any attached files) is sent in place of `user` when given.
 * `onProgress(charsSoFar)` is called as the reply streams in. Aborting `signal` cancels the
 * request and rejects with an AbortError; every other failure rejects with a GuideError.
 */
export async function makeGuide({ apiKey, model, system, user, content, onProgress, signal, fetchFn = fetch }) {
  const onText = onProgress ? (soFar) => onProgress(soFar.length) : null
  return readGuide(await send({ apiKey, body: guideRequest({ model, system, user, content }), onText, signal, fetchFn }))
}

/**
 * The check pass (system and content from buildCheckPrompt), resolving with [{ id, choice }] for
 * applyCheck. `model` is the guide's model; the request goes to helperModel(model).
 */
export async function checkAnswers({ apiKey, model, system, content, signal, fetchFn = fetch }) {
  const reply = readJson(await send({ apiKey, body: checkRequest({ model, system, content }), signal, fetchFn }))
  if (!Array.isArray(reply.answers)) throw new GuideError('bad')
  return reply.answers.filter((a) => a && typeof a.id === 'string' && typeof a.choice === 'string').map((a) => ({ id: a.id, choice: a.choice }))
}

const VERDICTS = ['right', 'partly', 'wrong']

/** Mark one typed answer (system and user from buildMarkPrompt): { verdict, feedback }. */
export async function markAnswer({ apiKey, system, user, signal, fetchFn = fetch }) {
  const reply = readJson(await send({ apiKey, body: markRequest({ system, user }), signal, fetchFn }))
  if (!VERDICTS.includes(reply.verdict)) throw new GuideError('bad')
  return { verdict: reply.verdict, feedback: typeof reply.feedback === 'string' ? reply.feedback.trim() : '' }
}

/**
 * "Explain more" (system and user from buildExplainPrompt). Streams: `onText(textSoFar)` gets the
 * whole text so far each time more arrives, so the page can simply replace what it shows.
 * Resolves with the full text.
 */
export async function explainQuestion({ apiKey, model, system, user, onText, signal, fetchFn = fetch }) {
  const reply = replyText(await send({ apiKey, body: explainRequest({ model, system, user }), onText, signal, fetchFn })).trim()
  if (!reply) throw new GuideError('bad')
  return reply
}
