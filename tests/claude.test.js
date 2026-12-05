import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GuideError, checkAnswers, errorKind, explainQuestion, guideRequest, makeGuide, markAnswer, readGuide } from '../src/lib/claude.js'
import { CHECK_SCHEMA, GUIDE_SCHEMA, MARK_SCHEMA, buildPrompt, checkGuide } from '../src/lib/study.js'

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

// ---- attachments and the small requests ------------------------------------------------

const BANNED = ['temperature', 'top_p', 'top_k', 'tool_choice', 'tools', 'fallbacks', 'output_format', 'citations', 'budget_tokens', 'disabled', 'stop_sequences']
function assertClean(body) {
  const json = JSON.stringify(body)
  for (const word of BANNED) assert.ok(!json.includes(`"${word}"`), `${word} is not sent`)
  assert.ok(!json.includes(KEY), 'the key is a header, never in the body')
}
const bodyOf = (calls) => JSON.parse(calls[0].init.body)
const PDF = { kind: 'pdf', name: 'Unit 4 slides.pdf', mediaType: 'application/pdf', data: 'JVBERi0xLjQK', from: 'canvas' }

test('makeGuide sends the content array with attached files in place of the text', async () => {
  const { system, user, content } = buildPrompt({ item: { title: 'Unit test' }, sources: [], attachments: [PDF], now: new Date(2026, 2, 10) })
  const { fetchFn, calls } = fakeFetch(() => streamOf(JSON.stringify(GUIDE)))
  await makeGuide({ apiKey: KEY, model: 'claude-opus-5-5', system, user, content, fetchFn })
  const body = bodyOf(calls)
  assert.deepEqual(body.messages, [{ role: 'user', content }])
  assert.deepEqual(body.messages[0].content.map((b) => b.type), ['text', 'document', 'text'])
  assertClean(body)
  assert.deepEqual(guideRequest({ system: 's', user: 'u', content: [] }).messages, [{ role: 'user', content: 'u' }], 'an empty array falls back to the text')
})

test('checkAnswers: helper model, effort low, the check schema, and the answers back', async () => {
  const answers = [{ id: 'q5', choice: 'b5' }, { id: 'q10', choice: 'a10' }]
  const content = [{ type: 'text', text: 'QUESTIONS' }]
  for (const [model, expected] of [['claude-opus-5-5', 'claude-sonnet-5-5'], ['claude-sonnet-5-5', 'claude-sonnet-5-5'], ['claude-haiku-5-5', 'claude-haiku-5-5']]) {
    const { fetchFn, calls } = fakeFetch(() => streamOf(JSON.stringify({ answers: [...answers, { id: 3, choice: 'x' }] })))
    assert.deepEqual(await checkAnswers({ apiKey: KEY, model, system: 'CHECK', content, fetchFn }), answers, 'malformed entries are left out')
    const body = bodyOf(calls)
    assert.equal(body.model, expected)
    assert.equal(body.stream, true)
    assert.ok(body.max_tokens >= 8000, 'room for thinking')
    assert.deepEqual(body.thinking, { type: 'adaptive' })
    assert.deepEqual(body.output_config, { effort: 'low', format: { type: 'json_schema', schema: CHECK_SCHEMA } })
    assert.equal(body.system, 'CHECK')
    assert.deepEqual(body.messages, [{ role: 'user', content }])
    assertClean(body)
  }
  assert.equal(await kindOf(checkAnswers({ apiKey: KEY, model: 'claude-opus-5-5', system: 's', content, fetchFn: fakeFetch(() => streamOf('{"nope":1}')).fetchFn })), 'bad')
})

test('markAnswer: always Haiku, effort low, the mark schema, verdict and feedback back', async () => {
  const { fetchFn, calls } = fakeFetch(() => streamOf(JSON.stringify({ verdict: 'partly', feedback: ' Missing the second step. ' })))
  assert.deepEqual(await markAnswer({ apiKey: KEY, system: 'MARK', user: 'ANSWER', fetchFn }), { verdict: 'partly', feedback: 'Missing the second step.' })
  const body = bodyOf(calls)
  assert.equal(body.model, 'claude-haiku-5-5')
  assert.ok(body.max_tokens >= 4000)
  assert.deepEqual(body.thinking, { type: 'adaptive' })
  assert.deepEqual(body.output_config, { effort: 'low', format: { type: 'json_schema', schema: MARK_SCHEMA } })
  assert.deepEqual(body.messages, [{ role: 'user', content: 'ANSWER' }])
  assertClean(body)
  assert.equal(await kindOf(markAnswer({ apiKey: KEY, system: 's', user: 'u', fetchFn: fakeFetch(() => streamOf('{"verdict":"maybe","feedback":""}')).fetchFn })), 'bad')
})

test('explainQuestion: helper model, effort low, no schema, streams the text so far', async () => {
  const text = 'The stem changes to tuv-, so the ending is -e, not -é.'
  const { fetchFn, calls } = fakeFetch(() => streamOf(text))
  const seen = []
  assert.equal(await explainQuestion({ apiKey: KEY, model: 'claude-opus-5-5', system: 'EXPLAIN', user: 'Q', onText: (soFar) => seen.push(soFar), fetchFn }), text)
  assert.deepEqual(seen, [text.slice(0, Math.ceil(text.length / 2)), text])
  const body = bodyOf(calls)
  assert.equal(body.model, 'claude-sonnet-5-5')
  assert.deepEqual(body.thinking, { type: 'adaptive' })
  assert.deepEqual(body.output_config, { effort: 'low' })
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Q' }])
  assertClean(body)
  assert.equal(await kindOf(explainQuestion({ apiKey: KEY, system: 's', user: 'u', fetchFn: fakeFetch(() => streamOf('   ')).fetchFn })), 'bad')
})

test('the small requests map failures like makeGuide, and never put the key in an error', async () => {
  const calls = {
    check: (fetchFn) => checkAnswers({ apiKey: KEY, model: 'claude-opus-5-5', system: 's', content: [{ type: 'text', text: 'c' }], fetchFn }),
    mark: (fetchFn) => markAnswer({ apiKey: KEY, system: 's', user: 'u', fetchFn }),
    explain: (fetchFn) => explainQuestion({ apiKey: KEY, model: 'claude-haiku-5-5', system: 's', user: 'u', fetchFn }),
  }
  const down = async () => {
    throw new TypeError('Failed to fetch')
  }
  for (const [name, call] of Object.entries(calls)) {
    assert.equal(await kindOf(call(fakeFetch(() => failure(401, 'authentication_error')).fetchFn)), 'key', name)
    assert.equal(await kindOf(call(fakeFetch(() => failure(429, 'rate_limit_error')).fetchFn)), 'busy', name)
    assert.equal(await kindOf(call(fakeFetch(() => failure(400, 'invalid_request_error')).fetchFn)), 'bad', name)
    assert.equal(await kindOf(call(fakeFetch(() => streamOf('', 'refusal')).fetchFn)), 'refused', name)
    assert.equal(await kindOf(call(fakeFetch(() => streamOf('{"answers":[', 'max_tokens')).fetchFn)), 'cutoff', name)
    assert.equal(await kindOf(call(down)), 'offline', name)
    const error = await call(fakeFetch(() => failure(403, 'permission_error')).fetchFn).catch((e) => e)
    assert.ok(!`${error.message} ${error.stack} ${JSON.stringify(error)}`.includes(KEY), name)
  }
  assert.equal(await kindOf(markAnswer({ apiKey: '', system: 's', user: 'u', fetchFn: down })), 'key')

  const controller = new AbortController()
  const hang = (_url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
  const pending = explainQuestion({ apiKey: KEY, system: 's', user: 'u', fetchFn: hang, signal: controller.signal })
  setTimeout(() => controller.abort(), 10)
  const aborted = await pending.catch((e) => e)
  assert.equal(aborted.name, 'AbortError')
  assert.ok(!(aborted instanceof GuideError))
})
