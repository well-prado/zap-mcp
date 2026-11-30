// Test helpers: a real Store on a throwaway SQLite file, a fake clock, and a way to "receive" messages.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WatchPolicy } from '../src/shared/types'
import { Store } from '../src/main/db'
import { Watches } from '../src/main/watches'

export const ACCOUNT = 'a1'
export const RODRIGO = '5548999990000@s.whatsapp.net'
export const MARIA = '5511988887777@s.whatsapp.net'
export const GROUP = '120363000000000000@g.us'
export const T0 = Date.parse('2026-11-29T12:00:00Z')

export function setup(opts: { policy?: WatchPolicy; realClock?: boolean } = {}) {
  const store = new Store(join(mkdtempSync(join(tmpdir(), 'zap-watch-')), 'zap.db'))
  store.createAccount(ACCOUNT, 'Teste')
  store.ensureChat(ACCOUNT, RODRIGO, { name: 'Rodrigo', isGroup: false, level: 'draft' })
  store.ensureChat(ACCOUNT, MARIA, { name: 'Maria', isGroup: false, level: 'read' })
  store.ensureChat(ACCOUNT, GROUP, { name: 'Equipe', isGroup: true, level: 'read' })
  store.setChatWatch(ACCOUNT, [RODRIGO, GROUP], true)
  store.setSettings({ watchPolicy: opts.policy ?? 'chosen' })

  let t = T0
  const clock = {
    now: () => (opts.realClock ? Date.now() : t),
    advance: (ms: number) => void (t += ms)
  }
  const watches = new Watches(store, { now: clock.now })

  let n = 0
  /** Store a message as if it arrived from WhatsApp now (or at `ts`). Returns its id. */
  const msg = (o: { chat?: string; fromMe?: boolean; ts?: number; text?: string; sender?: string; name?: string } = {}) => {
    const id = `m${++n}`
    const chat = o.chat ?? RODRIGO
    store.upsertMessages([
      {
        accountId: ACCOUNT,
        chatJid: chat,
        id,
        fromMe: !!o.fromMe,
        senderJid: o.fromMe ? undefined : (o.sender ?? chat),
        senderName: o.fromMe ? 'Eu' : (o.name ?? 'Rodrigo'),
        ts: o.ts ?? clock.now(),
        type: 'conversation',
        text: o.text ?? 'oi',
        raw: '{}'
      }
    ])
    return id
  }
  const chat = (jid = RODRIGO) => store.getChat(ACCOUNT, jid)!
  const create = (extra: Partial<Parameters<Watches['create']>[0]> = {}) =>
    watches.create({ accountId: ACCOUNT, chat: chat(extra.chat?.jid ?? RODRIGO), reason: 'Rodrigo confirmar as contas', ...extra })
  return { store, watches, clock, msg, chat, create }
}
