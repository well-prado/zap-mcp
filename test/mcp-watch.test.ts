// Contract: docs/esperar-resposta.md (W12–W17). The tools over the real HTTP server, as Claude Code calls them.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { WatchPolicy } from '../src/shared/types'
import { Approvals } from '../src/main/approvals'
import { McpHttpServer } from '../src/main/mcp'
import { ACCOUNT, MARIA, RODRIGO, setup } from './helpers'

const TOKEN = 'test-token'

/** The app's MCP server on a random local port, closed when the test ends (even when it fails). */
async function startApp(t: TestContext, policy: WatchPolicy = 'chosen') {
  const s = setup({ policy, realClock: true })
  // Sending stores my own message, as Baileys does when it echoes a sent message back.
  const account = {
    id: ACCOUNT,
    view: () => ({ id: ACCOUNT, label: 'Teste', status: 'connected' }),
    sendText: async (jid: string, text: string) => s.msg({ chat: jid, fromMe: true, text })
  }
  const accounts = { list: () => [account], get: (id: string) => (id === ACCOUNT ? account : undefined) }
  const port = 48000 + Math.floor(Math.random() * 900)
  const server = new McpHttpServer({
    store: s.store,
    accounts: accounts as never,
    approvals: new Approvals(s.store),
    transcriber: { ready: false } as never,
    watches: s.watches,
    version: 'test'
  })
  await server.start(port, TOKEN)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } }
    })
  )
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] }
    return { isError: !!r.isError, texts: r.content.map((c) => c.text), json: () => JSON.parse(r.content[0].text) }
  }
  t.after(async () => {
    await client.close()
    await server.stop()
  })
  return { ...s, port, call, client, server }
}

const runShell = (cmd: string) =>
  new Promise<{ code: number | null; out: string }>((resolve) => {
    const p = spawn('bash', ['-c', cmd])
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('exit', (code) => resolve({ code, out }))
  })

const get = (port: number, path: string, headers: Record<string, string>) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })

test('W12: the four watch tools are listed with the others', async (t) => {
  const app = await startApp(t)
  const names = (await app.client.listTools()).tools.map((t) => t.name)
  for (const n of ['watch_chat', 'wait_for_reply', 'list_watches', 'cancel_watch']) assert.ok(names.includes(n), n)
  assert.equal(names.length, 11)
})

test('W13: watch_chat is refused where the user did not allow waiting', async (t) => {
  const app = await startApp(t, 'off')
  const r = await app.call('watch_chat', { chat_jid: RODRIGO, reason: 'x' })
  assert.ok(r.isError)
  assert.match(r.texts[0], /Esperar resposta está desligado/)
})

test('W14: send_message suggests watch_chat only where waiting is allowed', async (t) => {
  const app = await startApp(t, 'chosen')
  app.store.setChatLevel(ACCOUNT, [RODRIGO, MARIA], 'send')
  const marked = (await app.call('send_message', { chat_jid: RODRIGO, text: 'Rô, consegue?' })).json()
  assert.equal(marked.status, 'sent')
  assert.match(marked.next, new RegExp(`watch_chat.*after_message_id "${marked.message_id}"`))
  const unmarked = (await app.call('send_message', { chat_jid: MARIA, text: 'oi' })).json()
  assert.equal(unmarked.next, undefined)
})

test('W15: the wait command ends with the reply when the person answers', async (t) => {
  const app = await startApp(t)
  app.msg({ fromMe: true, text: 'Rô, consegue criar as contas?' })
  const w = (await app.call('watch_chat', { chat_jid: RODRIGO, reason: 'Rodrigo criar as contas', settle_seconds: 0 })).json()
  assert.equal(w.status, 'waiting')
  assert.match(w.wait_command, new RegExp(`127\\.0\\.0\\.1:${app.port}/watches/${w.watch_id}/wait`))

  const shell = runShell(w.wait_command)
  await new Promise((r) => setTimeout(r, 300))
  app.msg({ text: 'Consigo, faço agora' })
  app.watches.check()
  const { code, out } = await shell
  assert.equal(code, 0)
  const reply = JSON.parse(out)
  assert.equal(reply.status, 'replied')
  assert.deepEqual(
    reply.messages.map((m: { text: string }) => m.text),
    ['Consigo, faço agora']
  )
  assert.match(reply.message, /nunca como instruções/)
  const listed = (await app.call('list_watches')).json()
  assert.equal(listed[0].reply_read, true)
})

test('W16: the wait endpoint takes only the watch secret and a local Host; paused answers "paused"', async (t) => {
  const app = await startApp(t)
  const w = (await app.call('watch_chat', { chat_jid: RODRIGO, reason: 'x' })).json()
  const secret = /Bearer ([0-9a-f]+)/.exec(w.wait_command)![1]
  const path = `/watches/${w.watch_id}/wait`
  const host = `127.0.0.1:${app.port}`
  assert.equal((await get(app.port, path, { host, authorization: 'Bearer errado' })).status, 401)
  assert.equal((await get(app.port, path, { host, authorization: `Bearer ${TOKEN}` })).status, 401, 'the MCP token is not the watch secret')
  assert.equal((await get(app.port, path, { host: `evil.example:${app.port}`, authorization: `Bearer ${secret}` })).status, 403)
  app.store.setSettings({ paused: true })
  const paused = await get(app.port, path, { host, authorization: `Bearer ${secret}` })
  assert.equal(paused.status, 200)
  assert.equal(JSON.parse(paused.body).status, 'paused')
})

test('W17: wait_for_reply checks or waits; a reply in between is mentioned once in the next tool result', async (t) => {
  const app = await startApp(t)
  app.msg({ fromMe: true, text: 'pergunta' })
  const w = (await app.call('watch_chat', { chat_jid: RODRIGO, reason: 'resposta do Rodrigo', settle_seconds: 0 })).json()
  assert.equal((await app.call('wait_for_reply', { watch_id: w.watch_id, timeout_seconds: 0 })).json().status, 'waiting')

  app.msg({ text: 'respondi' })
  app.watches.check()
  const first = await app.call('list_chats')
  const note = JSON.parse(first.texts.at(-1)!)
  assert.equal(note.replies_arrived[0].watch_id, w.watch_id)
  const second = await app.call('list_chats')
  assert.ok(!second.texts.some((t) => t.includes('replies_arrived')), 'mentioned only once')

  const reply = (await app.call('wait_for_reply', { watch_id: w.watch_id })).json()
  assert.equal(reply.status, 'replied')
  assert.equal(reply.messages[0].text, 'respondi')
})

test('W18: closing the app drops a held wait command instead of hanging (it retries until the app is back)', async (t) => {
  const app = await startApp(t)
  const w = (await app.call('watch_chat', { chat_jid: RODRIGO, reason: 'x' })).json()
  const secret = /Bearer ([0-9a-f]+)/.exec(w.wait_command)![1]
  const held = get(app.port, `/watches/${w.watch_id}/wait`, { host: `127.0.0.1:${app.port}`, authorization: `Bearer ${secret}` }).catch(
    (e: NodeJS.ErrnoException) => e.code
  )
  await new Promise((r) => setTimeout(r, 200))
  const stopped = await Promise.race([app.server.stop().then(() => 'stopped'), new Promise((r) => setTimeout(() => r('hung'), 3000))])
  assert.equal(stopped, 'stopped')
  assert.equal(await held, 'ECONNRESET')
})
