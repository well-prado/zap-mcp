# Esperar resposta (watch_chat): contract

Claude sends something on WhatsApp that the user's task needs an answer to, then waits for the reply and picks the task back up when it arrives. The app decides where Claude may wait, the same way it decides what Claude can read and send.

## Permission

- **Setting:** "Chats e permissões › Esperar resposta", stored as `watchPolicy`. New installs start on **Só nos chats marcados** with no chat marked.

  | Option | Claude can wait in |
  | --- | --- |
  | Desligado (`off`) | no chat |
  | Só nos chats marcados (`chosen`) | the chats you mark with "Esperar resposta" (the `watch` column), among the ones it can read |
  | Em todos os chats liberados (`all`) | every chat that isn't Bloqueado |

- **Blocked chats:** a blocked chat can never be watched. To Claude it looks the same as a chat that doesn't exist.
- **Losing permission while waiting:** if you block or unmark the chat, or turn the setting off, the watch ends as `revoked`, and Claude gets nothing from that chat.
- **Pause:** "Pausar acesso do Claude" also stops the wait command. It answers `paused` right away.

## How Claude waits

1. **`watch_chat`** registers the watch. It takes:
   - `chat_jid` and `reason`;
   - optionally `after_message_id`, `from` (in groups: a name, a phone number or a jid), `expires_in_minutes` (default 24 h, max 7 days) and `settle_seconds` (default 20).
   - It returns a `watch_id` and a `wait_command`.
2. **In Claude Code**, Claude runs `wait_command` in the background.
   - It is one local `curl` held open, authorized by a secret that belongs to that one watch, not the MCP token.
   - It ends and prints the reply as JSON when the person answers. Claude Code wakes Claude up when a background command ends.
   - If the app is closed or restarts, the command retries until the app is back, and gives up a little after the watch expires.
3. **Without background commands** (Claude Desktop):
   - `wait_for_reply` waits up to `timeout_seconds` (default 50).
   - The app shows a notification when someone replies.
   - The next Zap MCP tool result mentions the reply once, so Claude knows to read it.
4. **What counts as the reply:**
   - **Reference point:** messages after `after_message_id`; if Claude doesn't give one, after Claude's last message (if sent within the last 10 minutes); otherwise after the moment the watch was created.
   - **Excluded:** Claude's own messages, deleted messages, and old messages that arrive late through history sync.
   - **Quiet period:** after the first reply, the watch waits `settle_seconds` with no new message, so an answer sent as several messages arrives in one piece.

## Scenarios

| # | Scenario | Test |
| --- | --- | --- |
| W1 | With the setting off, no chat can be watched | `test/watches.test.ts` |
| W2 | "Só nos chats marcados" accepts a marked chat and refuses an unmarked one | `test/watches.test.ts` |
| W3 | "Todos" accepts any chat Claude can read, never a blocked one | `test/watches.test.ts` |
| W4 | The reply is the next message from the other person after the reference, once the quiet period has passed. Claude's own messages and late history sync never count | `test/watches.test.ts` |
| W5 | An answer sent as several messages arrives in one piece | `test/watches.test.ts` |
| W6 | In a group, `from` makes only that person count (by name or phone) | `test/watches.test.ts` |
| W7 | With no answer, the watch expires | `test/watches.test.ts` |
| W8 | Blocking the chat, unmarking it or turning waiting off ends the watch as `revoked` | `test/watches.test.ts` |
| W9 | Waiting returns as soon as the reply arrives, or the current state after the timeout | `test/watches.test.ts` |
| W10 | Only one waiting watch per chat: a new one replaces the old | `test/watches.test.ts` |
| W11 | `cancel_watch` stops waiting; an unknown id is an error | `test/watches.test.ts` |
| W12 | The four tools are listed (11 in total) | `test/mcp-watch.test.ts` |
| W13 | `watch_chat` is refused where waiting isn't allowed, and says where to turn it on | `test/mcp-watch.test.ts` |
| W14 | `send_message` suggests `watch_chat` only where waiting is allowed | `test/mcp-watch.test.ts` |
| W15 | The real `wait_command` (bash + curl) ends with the reply when the person answers | `test/mcp-watch.test.ts` |
| W16 | The wait endpoint accepts only the watch's own secret (not even the MCP token) and a local `Host`; when paused it answers `paused` | `test/mcp-watch.test.ts` |
| W17 | `wait_for_reply` checks or waits; a reply that arrives in between is mentioned once in the next tool result | `test/mcp-watch.test.ts` |
| W18 | Closing the app drops a held wait command instead of hanging | `test/mcp-watch.test.ts` |

Each rule was switched off once to confirm its test fails. Run them with `npm test`.
