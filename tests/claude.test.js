import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GuideError, errorKind, guideRequest, makeGuide, readGuide } from '../src/lib/claude.js'
import { GUIDE_SCHEMA, checkGuide } from '../src/lib/study.js'

const KEY = 'test-key-not-real'

const question = (n, extra = {}) => ({ id: `q${n}`, topic: 'Stems', kind: 'recall', prompt: `Question ${n}`, options: [], answer: `Answer ${n}`, explanation: 'Because.', basedOn: '', ...extra })
const GUIDE = { basis: 'title', topics: ['Stems'], terms: [{ term: 'stem', meaning: 'The part that changes.' }], questions: [1, 2, 3, 4, 5, 6].map((n) => question(n)) }

/** A Messages stream as the API sends it: message_start, one thinking and one text block, message_delta, message_stop. */
function sse(text, stopReason = 'end_turn') {
  const half = Math.ceil(text.length / 2)
  const events = [
    ['message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
    ['ping', { type: 'ping' }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: text.slice(0, half) } }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: text.slice(half) } }],
    ['content_block_stop', { type: 'content_block_stop', index: 1 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 50 } }],
    ['message_stop', { type: 'message_stop' }],
  ]
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('')
}

const streamOf = (text, stopReason) => new Response(sse(text, stopReason), { status: 200, headers: { 'content-type': 'text/event-stream' } })
// x-should-retry: false keeps the SDK from waiting and trying again, so the tests stay quick.
const failure = (status, type) => new Response(JSON.stringify({ type: 'error', error: { type, message: 'no' } }), { status, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' } })

function fakeFetch(respond) {
  const calls = []
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), init })
    return respond()
  }
  return { fetchFn, calls }
}

const kindOf = (promise) => promise.then(() => 'no error', (error) => (error instanceof GuideError ? error.kind : `not a GuideError: ${error}`))
const ask = (fetchFn, extra = {}) => makeGuide({ apiKey: KEY, model: 'claude-sonnet-5-5', system: 'SYSTEM TEXT', user: 'USER TEXT', fetchFn, ...extra })

test('one streamed request with the schema, adaptive thinking and no parameters the models reject', async () => {
  const { fetchFn, calls } = fakeFetch(() => streamOf(JSON.stringify(GUIDE)))
  const seen = []
  const raw = await ask(fetchFn, { onProgress: (chars) => seen.push(chars) })

  assert.deepEqual(raw, GUIDE)
  assert.equal(checkGuide(raw).questions.length, 6)
  assert.deepEqual(seen, [Math.ceil(JSON.stringify(GUIDE).length / 2), JSON.stringify(GUIDE).length], 'progress is the characters so far')

  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /^https:\/\/api\.anthropic\.com\/v1\/messages/)
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.model, 'claude-sonnet-5-5')
  assert.equal(body.stream, true)
  assert.equal(body.max_tokens, 32000)
  assert.deepEqual(body.thinking, { type: 'adaptive' })
  assert.deepEqual(body.output_config, { effort: 'medium', format: { type: 'json_schema', schema: GUIDE_SCHEMA } })
  assert.equal(body.system, 'SYSTEM TEXT')
  assert.deepEqual(body.messages, [{ role: 'user', content: 'USER TEXT' }])
  for (const banned of ['temperature', 'top_p', 'top_k', 'tool_choice', 'tools', 'cache_control', 'output_format', 'fallbacks']) assert.ok(!(banned in body), `${banned} is not sent`)
  assert.ok(!JSON.stringify(body).includes('budget_tokens'))
  assert.ok(!JSON.stringify(body).includes(KEY), 'the key is a header, never in the body')
})

test('the model defaults to the careful one', () => {
  assert.equal(guideRequest({ system: 's', user: 'u' }).model, 'claude-opus-5-5')
})

test('a rejected key is "key", and the key is in no part of the error', async () => {
  for (const [status, type] of [[401, 'authentication_error'], [403, 'permission_error']]) {
    const error = await ask(fakeFetch(() => failure(status, type)).fetchFn).catch((e) => e)
    assert.ok(error instanceof GuideError)
    assert.equal(error.kind, 'key')
    assert.equal(error.status, status)
    assert.ok(!`${error.message} ${error.stack} ${JSON.stringify(error)}`.includes(KEY))
  }
  assert.equal(await kindOf(makeGuide({ apiKey: '', system: 's', user: 'u', fetchFn: fakeFetch(() => failure(500)).fetchFn })), 'key')
})

test('rate limits, overload and server errors are "busy"; a bad request is "bad"', async () => {
  assert.equal(await kindOf(ask(fakeFetch(() => failure(429, 'rate_limit_error')).fetchFn)), 'busy')
  assert.equal(await kindOf(ask(fakeFetch(() => failure(529, 'overloaded_error')).fetchFn)), 'busy')
  assert.equal(await kindOf(ask(fakeFetch(() => failure(500, 'api_error')).fetchFn)), 'busy')
  assert.equal(await kindOf(ask(fakeFetch(() => failure(400, 'invalid_request_error')).fetchFn)), 'bad')
  assert.equal(await kindOf(ask(fakeFetch(() => failure(404, 'not_found_error')).fetchFn)), 'bad')
})

test('a refusal and a cut-off reply are told apart before anything is parsed', async () => {
  assert.equal(await kindOf(ask(fakeFetch(() => streamOf('', 'refusal')).fetchFn)), 'refused')
  assert.equal(await kindOf(ask(fakeFetch(() => streamOf(JSON.stringify(GUIDE).slice(0, 80), 'max_tokens')).fetchFn)), 'cutoff')
  assert.equal(await kindOf(ask(fakeFetch(() => streamOf('not json at all')).fetchFn)), 'bad')
  assert.throws(() => readGuide({ stop_reason: 'end_turn', content: [] }), (e) => e.kind === 'bad')
})

test('no connection is "offline"', async () => {
  const down = async () => {
    throw new TypeError('Failed to fetch')
  }
  assert.equal(await kindOf(makeGuide({ apiKey: KEY, system: 's', user: 'u', fetchFn: down })), 'offline')
  assert.equal(errorKind(new TypeError('Failed to fetch')), 'offline')
  assert.equal(errorKind(new Error('anything else')), 'bad')
})

test('cancelling rejects with an AbortError, not a GuideError', async () => {
  const controller = new AbortController()
  const hang = (_url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
  const pending = makeGuide({ apiKey: KEY, system: 's', user: 'u', fetchFn: hang, signal: controller.signal })
  setTimeout(() => controller.abort(), 10)
  const error = await pending.catch((e) => e)
  assert.equal(error.name, 'AbortError')
  assert.ok(!(error instanceof GuideError))
})
