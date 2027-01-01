const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

function report(t, files, ...options) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cxusage-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  files.forEach((events, index) => {
    fs.writeFileSync(path.join(root, index + '.jsonl'), events.map(event => JSON.stringify(event)).join('\n'))
  })
  const stub = path.join(root, 'pricing.cjs')
  fs.writeFileSync(stub, `global.fetch = async () => ({
    ok: true, json: async () => ({ data: [{ id: 'demo', pricing: { input: 1, output: 2 } }] })
  })`)
  const output = execFileSync(process.execPath, [
    '--require', stub, path.join(__dirname, '../dist/cli.js'),
    'daily', '--json', '--root', root, '--tz', 'UTC', ...options,
  ], { encoding: 'utf8' })
  return output.trim().split('\n').map(line => JSON.parse(line))
}

const usage = (input, output) => ({ input_tokens: input, output_tokens: output })
const event = (total, last, day = '01') => ({
  type: 'event_msg', timestamp: '2026-06-' + day + 'T12:00:00Z', model: 'demo',
  payload: { type: 'token_count', info: { total_token_usage: total, last_token_usage: last } },
})

test('counts each increment once, including when filtering out the first day', t => {
  const events = [
    event(usage(100, 20), usage(null, null)),
    event(usage(130, 25), usage(30, 5), '02'),
    event(usage(130, 25), usage(30, 5), '02'),
  ]
  const [row] = report(t, [events], '--from', '2026-06-02', '--by', 'model')
  assert.deepEqual(row, {
    date: '2026-06-02', model: 'demo', events: 2,
    input_tokens: 30, output_tokens: 5, total_tokens: 35, est_cost: 40,
  })
})

test('keeps separate baselines for files, resets and last-only events', t => {
  const [row] = report(t, [[
    event(usage(12, 3)), event(null, usage(4, 2)), event(usage(18, 7)),
    event(usage(1, 1)),
  ], [event(usage(15, 3))]])
  assert.equal(row.events, 5)
  assert.equal(row.input_tokens, 34)
  assert.equal(row.output_tokens, 11)
})

test('preserves legacy records and handles missing fields independently', t => {
  const [row] = report(t, [[
    event(usage(7, null), usage(7, 2)),
    event(usage(9, 3)),
    { timestamp: '2026-06-01T12:00:00Z', usage: { prompt_tokens: 5, completion_tokens: 4 } },
  ]])
  assert.equal(row.input_tokens, 14)
  assert.equal(row.output_tokens, 7)
})
