// Contract: docs/esperar-resposta.md (W1–W11). The engine, with a real database and a fake clock.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GROUP, MARIA, RODRIGO, setup, T0 } from './helpers'

test('W1: with waiting turned off, no chat can be watched', () => {
  const { create } = setup({ policy: 'off' })
  assert.throws(() => create(), /desligado/)
})

test('W2: "only marked chats" allows a marked chat and refuses an unmarked one', () => {
  const { create, chat } = setup({ policy: 'chosen' })
  assert.equal(create().status, 'waiting')
  assert.throws(() => create({ chat: chat(MARIA) }), /não está liberado em "Maria"/)
})

test('W3: "all chats" allows any chat Claude can see, never a blocked one', () => {
  const { create, chat, store } = setup({ policy: 'all' })
  assert.equal(create({ chat: chat(MARIA) }).status, 'waiting')
  store.setChatLevel('a1', [MARIA], 'blocked')
  assert.throws(() => create({ chat: chat(MARIA) }))
})

test('W4: the reply is the next message from the other person, after the quiet period', () => {
  const { create, watches, msg, clock } = setup()
  const old = msg({ text: 'mensagem antiga', ts: T0 - 3_600_000 })
  msg({ fromMe: true, text: 'Rô, consegue criar as contas?' })
  const w = create({ settleSeconds: 20 })
  assert.equal(w.afterMessageId, 'm2', 'counts after my last message')

  clock.advance(5_000)
  msg({ fromMe: true, text: 'outra minha' }) // my own messages never count
  msg({ text: 'resposta velha da sincronização', ts: T0 - 86_400_000 }) // late history sync never counts
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'waiting')

  clock.advance(5_000)
  const reply = msg({ text: 'Consigo sim, faço agora' })
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'waiting', 'still inside the quiet period')
  clock.advance(20_000)
  watches.check()
  const done = watches.get(w.id)!
  assert.equal(done.status, 'replied')
  assert.deepEqual(done.replyIds, [reply])
  assert.ok(!done.replyIds.includes(old))
})

test('W5: an answer sent as several messages arrives whole', () => {
  const { create, watches, msg, clock } = setup()
  msg({ fromMe: true })
  const w = create({ settleSeconds: 20 })
  const a = msg({ text: 'Opa' })
  watches.check()
  clock.advance(15_000)
  const b = msg({ text: 'faço hoje à noite' })
  watches.check()
  clock.advance(15_000)
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'waiting', 'the second message restarted the quiet period')
  clock.advance(6_000)
  watches.check()
  assert.deepEqual(watches.get(w.id)!.replyIds, [a, b])
})

test('W6: in a group, `from` makes only that person count', () => {
  const { create, watches, msg, chat } = setup()
  msg({ chat: GROUP, fromMe: true })
  const w = create({ chat: chat(GROUP), from: 'Rodrigo', settleSeconds: 0 })
  msg({ chat: GROUP, sender: MARIA, name: 'Maria', text: 'eu também quero saber' })
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'waiting')
  const r = msg({ chat: GROUP, sender: RODRIGO, name: 'Rodrigo', text: 'feito' })
  watches.check()
  assert.deepEqual(watches.get(w.id)!.replyIds, [r])

  // by phone number too
  const w2 = create({ chat: chat(GROUP), from: '+55 48 99999-0000', afterMessageId: r, settleSeconds: 0 })
  const r2 = msg({ chat: GROUP, sender: RODRIGO, name: 'Rô', text: 'de novo' })
  watches.check()
  assert.deepEqual(watches.get(w2.id)!.replyIds, [r2])
})

test('W7: with no answer, the watch expires', () => {
  const { create, watches, clock } = setup()
  const w = create({ expiresInMinutes: 60 })
  clock.advance(59 * 60_000)
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'waiting')
  clock.advance(60_000)
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'expired')
})

test('W8: taking the permission away ends the watch as revoked', () => {
  for (const takeAway of [
    (s: ReturnType<typeof setup>) => s.store.setChatLevel('a1', [RODRIGO], 'blocked'),
    (s: ReturnType<typeof setup>) => s.store.setChatWatch('a1', [RODRIGO], false),
    (s: ReturnType<typeof setup>) => s.store.setSettings({ watchPolicy: 'off' })
  ]) {
    const s = setup()
    const w = s.create()
    takeAway(s)
    s.msg({ text: 'resposta que o Claude não pode mais ver' })
    s.watches.check()
    assert.equal(s.watches.get(w.id)!.status, 'revoked')
  }
})

test('W9: wait() returns when the reply arrives, or the current state after the timeout', async () => {
  const { create, watches, msg } = setup({ realClock: true })
  const w = create({ settleSeconds: 0 })
  assert.equal((await watches.wait(w.id, 30)).status, 'waiting')
  const waiting = watches.wait(w.id, 5_000)
  msg({ text: 'pronto' })
  watches.check()
  const done = await waiting
  assert.equal(done.status, 'replied')
  assert.equal(done.replyIds.length, 1)
})

test('W10: one waiting watch per chat: a new one replaces the old', () => {
  const { create, watches } = setup()
  const a = create({ reason: 'primeira pergunta' })
  const b = create({ reason: 'segunda pergunta' })
  assert.equal(watches.get(a.id)!.status, 'cancelled')
  assert.equal(watches.get(b.id)!.status, 'waiting')
  assert.equal(watches.waitingCount(), 1)
})

test('W11: cancel stops waiting; an unknown id is an error', () => {
  const { create, watches } = setup()
  const w = create()
  assert.equal(watches.cancel(w.id).status, 'cancelled')
  assert.throws(() => watches.cancel('w_0000000000'), /não existe/)
})

test('a reply that came in before the watch was created still counts (after my question)', () => {
  const { create, watches, msg } = setup()
  msg({ fromMe: true, text: 'pergunta' })
  const r = msg({ text: 'resposta rápida' })
  const w = create({ settleSeconds: 0 })
  assert.equal(w.status, 'replied')
  assert.deepEqual(watches.get(w.id)!.replyIds, [r])
})

test('with no recent message of mine, only what arrives after the watch counts', () => {
  const { create, watches, msg, clock } = setup()
  msg({ fromMe: true, text: 'pergunta de ontem', ts: T0 - 86_400_000 })
  msg({ text: 'resposta de ontem', ts: T0 - 86_000_000 })
  const w = create({ settleSeconds: 0 })
  assert.equal(w.afterMessageId, undefined)
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'waiting')
  clock.advance(1_000)
  msg({ text: 'nova' })
  watches.check()
  assert.equal(watches.get(w.id)!.status, 'replied')
})
