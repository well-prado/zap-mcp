/**
 * Claude waiting for a reply in a WhatsApp chat (watch_chat / wait_for_reply).
 *
 * A watch means "tell Claude when someone answers in this chat after message X". The app checks
 * it whenever new messages arrive, and every few seconds for the quiet period and the expiry. So the
 * reply is caught the same way whether Claude is waiting on a tool call or on a background command,
 * or comes back to ask later.
 *
 * The permission belongs to the app, like the read/send levels: a chat Claude can't see, or one the
 * watch policy leaves out, can't be watched. If the permission goes away while Claude waits, the watch
 * ends as 'revoked'.
 */
import { EventEmitter } from 'node:events'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { ChatView, WatchPolicy, WatchStatus, WatchView } from '@shared/types'
import type { Store, StoredMessage } from './db'

export const WATCH_DEFAULT_MINUTES = 24 * 60
export const WATCH_MAX_MINUTES = 7 * 24 * 60
export const WATCH_DEFAULT_SETTLE_S = 20
export const WATCH_MAX_SETTLE_S = 300
export const MAX_WAITING = 20
/** With no after_message_id, my last message counts as "what Claude just sent" if it is at most this old. */
const RECENT_SENT_MS = 10 * 60_000
/** WhatsApp timestamps come from the server; a reply may look up to this much older than the reference. */
const SKEW_MS = 2 * 60_000
const TICK_MS = 5_000

type StoredWatch = WatchView & { afterRowid: number; secret: string }

export class WatchError extends Error {}

/** Whether Claude may wait for a reply in this chat: it must see the chat, and the policy must include it. */
export function canWatch(policy: WatchPolicy, chat: ChatView | undefined): boolean {
  if (!chat || chat.level === 'blocked') return false
  return policy === 'all' || (policy === 'chosen' && chat.watch)
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
const digits = (s: string) => s.replace(/\D/g, '')

/**
 * Does message `m` come from the person named in `from`? `from` can be the name read_messages shows,
 * a phone number, or a jid.
 */
export function fromMatches(store: Store, accountId: string, from: string, m: StoredMessage): boolean {
  const f = from.trim()
  if (f.includes('@')) return !!m.sender_jid && store.resolveJid(accountId, m.sender_jid) === store.resolveJid(accountId, f)
  const phone = digits(f)
  if (phone.length >= 8 && /^[\d\s()+.-]+$/.test(f)) {
    const sender = digits((m.sender_jid ?? '').split('@')[0])
    return sender.length >= 8 && (sender.endsWith(phone) || phone.endsWith(sender))
  }
  return !!m.sender_name && plain(m.sender_name) === plain(f)
}

export interface CreateWatch {
  accountId: string
  chat: ChatView
  reason: string
  afterMessageId?: string
  from?: string
  expiresInMinutes?: number
  settleSeconds?: number
}

const clamp = (v: number | undefined, def: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(v ?? def)))

const view = ({ afterRowid: _r, secret: _s, ...w }: StoredWatch): WatchView => w

export class Watches extends EventEmitter {
  private waiters = new Map<string, Set<(w: WatchView) => void>>()
  /** When this app first saw each candidate reply (local clock), for the quiet period. Key: watch|message. */
  private seen = new Map<string, number>()
  /** Replied watches already mentioned to Claude in another tool's result. */
  private announced = new Set<string>()
  private timer?: NodeJS.Timeout
  private readonly now: () => number

  constructor(
    private readonly store: Store,
    opts: { now?: () => number } = {}
  ) {
    super()
    this.now = opts.now ?? Date.now
  }

  start(): void {
    this.stop()
    this.check()
    this.timer = setInterval(() => this.check(), TICK_MS)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  /** Start waiting for a reply. One waiting watch per chat: a new one replaces the old. */
  create(input: CreateWatch): WatchView & { secret: string } {
    const { chat, accountId } = input
    const policy = this.store.getSettings().watchPolicy
    if (!canWatch(policy, chat)) {
      throw new WatchError(
        policy === 'off'
          ? 'Esperar resposta está desligado no app Zap MCP. O usuário pode ligar em Chats e permissões › Esperar resposta.'
          : `Esperar resposta não está liberado em "${chat.name}". O usuário pode marcar este chat, ou liberar em todos, em Chats e permissões › Esperar resposta, no app Zap MCP.`
      )
    }
    const reason = input.reason.trim().slice(0, 300)
    if (!reason) throw new WatchError('Diga em reason o que você está esperando (aparece para o usuário no app).')

    const now = this.now()
    let ref: { id?: string; rowid: number; ts: number }
    if (input.afterMessageId) {
      const r = this.store.messageRef(accountId, chat.jid, input.afterMessageId)
      if (!r) throw new WatchError('after_message_id não é uma mensagem deste chat.')
      ref = { id: input.afterMessageId, ...r }
    } else {
      const mine = this.store.lastFromMe(accountId, chat.jid)
      ref = mine && now - mine.ts <= RECENT_SENT_MS ? mine : { rowid: this.store.maxMessageRowid(), ts: now }
    }

    for (const old of this.store.listWatches({ status: 'waiting', limit: 500 })) {
      if (old.accountId === accountId && old.chatJid === chat.jid) this.finish(old.id, 'cancelled')
    }
    if (this.store.listWatches({ status: 'waiting', limit: 500 }).length >= MAX_WAITING) {
      throw new WatchError(`Já há ${MAX_WAITING} esperas ativas. Cancele as que não precisa mais com cancel_watch.`)
    }

    const w: StoredWatch = {
      id: `w_${randomBytes(5).toString('hex')}`,
      accountId,
      chatJid: chat.jid,
      chatName: chat.name,
      reason,
      from: chat.isGroup && input.from?.trim() ? input.from.trim().slice(0, 120) : undefined,
      afterMessageId: ref.id,
      afterRowid: ref.rowid,
      afterTs: ref.ts,
      settleMs: clamp(input.settleSeconds, WATCH_DEFAULT_SETTLE_S, 0, WATCH_MAX_SETTLE_S) * 1000,
      createdAt: now,
      expiresAt: now + clamp(input.expiresInMinutes, WATCH_DEFAULT_MINUTES, 1, WATCH_MAX_MINUTES) * 60_000,
      status: 'waiting',
      replyIds: [],
      delivered: false,
      secret: randomBytes(24).toString('hex')
    }
    this.store.insertWatch(w)
    this.emit('changed')
    this.check() // the answer may already be there
    return { ...this.get(w.id)!, secret: w.secret }
  }

  /** Look at every waiting watch: revoke, fire or expire it. Cheap; runs on every new message and every few seconds. */
  check(): void {
    const policy = this.store.getSettings().watchPolicy
    const now = this.now()
    for (const w of this.store.listWatches({ status: 'waiting', limit: 500 })) {
      if (!canWatch(policy, this.store.getChat(w.accountId, w.chatJid))) {
        this.finish(w.id, 'revoked')
        continue
      }
      const replies = this.store
        .incomingAfter(w.accountId, w.chatJid, w.afterRowid, w.afterTs - SKEW_MS)
        .filter((m) => !w.from || fromMatches(this.store, w.accountId, w.from, m))
      if (replies.length) {
        // Wait for a quiet moment, so a reply sent as several messages arrives whole.
        const lastSeen = Math.max(...replies.map((m) => this.firstSeen(w.id, m.id, now)))
        if (now - lastSeen >= w.settleMs || now >= w.expiresAt) {
          this.finish(
            w.id,
            'replied',
            replies.map((m) => m.id)
          )
          continue
        }
      }
      if (now >= w.expiresAt) this.finish(w.id, 'expired')
    }
  }

  get(id: string): WatchView | undefined {
    const w = this.store.getWatch(id)
    return w ? view(w) : undefined
  }

  list(opts: { status?: WatchStatus; limit?: number } = {}): WatchView[] {
    return this.store.listWatches(opts).map(view)
  }

  waitingCount(): number {
    return this.store.listWatches({ status: 'waiting', limit: 500 }).length
  }

  /** The watch, if `secret` is the one handed out with it (the local wait command). */
  bySecret(id: string, secret: string): WatchView | undefined {
    const w = this.store.getWatch(id)
    if (!w) return undefined
    const [a, b] = [Buffer.from(w.secret), Buffer.from(secret)]
    return a.length === b.length && timingSafeEqual(a, b) ? view(w) : undefined
  }

  secretOf(id: string): string | undefined {
    return this.store.getWatch(id)?.secret
  }

  cancel(id: string): WatchView {
    const w = this.get(id)
    if (!w) throw new WatchError('watch_id não existe.')
    if (w.status === 'waiting') this.finish(id, 'cancelled')
    return this.get(id)!
  }

  /** Resolves as soon as the watch is no longer waiting, or with its current state after `timeoutMs`. */
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<WatchView> {
    const w = this.get(id)
    if (!w) return Promise.reject(new WatchError('watch_id não existe.'))
    if (w.status !== 'waiting' || signal?.aborted) return Promise.resolve(w)
    return new Promise((resolve) => {
      const set = this.waiters.get(id) ?? new Set()
      this.waiters.set(id, set)
      const done = (v?: WatchView) => {
        if (timer) clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        set.delete(done)
        resolve(v ?? this.get(id)!)
      }
      const onAbort = () => done()
      const timer = Number.isFinite(timeoutMs) ? setTimeout(() => done(), Math.max(0, timeoutMs)) : undefined
      set.add(done)
      signal?.addEventListener('abort', onAbort)
    })
  }

  /** Wake every waiter with the current state (used when the user pauses Claude's access). */
  interrupt(): void {
    for (const [id, set] of this.waiters) {
      const w = this.get(id)
      if (w) for (const done of [...set]) done(w)
    }
  }

  markDelivered(id: string): void {
    this.store.updateWatch(id, { delivered: true })
    this.emit('changed')
  }

  /** Replies Claude hasn't read yet and hasn't been told about in this app session (each one is mentioned once). */
  takeUnannounced(): WatchView[] {
    const fresh = this.list({ status: 'replied', limit: 50 }).filter((w) => !w.delivered && !this.announced.has(w.id))
    for (const w of fresh) this.announced.add(w.id)
    return fresh
  }

  private firstSeen(watchId: string, messageId: string, now: number): number {
    const key = `${watchId}|${messageId}`
    let t = this.seen.get(key)
    if (t === undefined) {
      t = now
      this.seen.set(key, t)
    }
    return t
  }

  private finish(id: string, status: WatchStatus, replyIds?: string[]): void {
    this.store.updateWatch(id, status === 'replied' ? { status, repliedAt: this.now(), replyIds } : { status })
    for (const k of this.seen.keys()) if (k.startsWith(`${id}|`)) this.seen.delete(k)
    const w = this.get(id)!
    if (status === 'replied') this.emit('replied', w)
    this.emit('changed')
    const set = this.waiters.get(id)
    this.waiters.delete(id)
    for (const done of [...(set ?? [])]) done(w)
  }
}
