-- 0124 — a fifth signup source: 'book', the early-access request filed alongside a book request.
--
-- book-fulfillment sends the reader's early-access request through the intake (channel "book",
-- forwarded as `source: 'book'`) when the same visitor requests the Common Practice book. The
-- row is stamped `source = 'book'` so the queue history says how it arrived.
--
--   source — 'web' | 'chat' | 'book' (intake) | 'app' (notify-self) | 'invite' (super_admin invite).
--            NULL = written by another path (unchanged from 0105).
--
-- Widens 0120's `signup_approvals_source_check`. Drop + re-add in ONE statement is idempotent
-- (runs at startup on every replica) and never leaves a window without the CHECK. Every existing
-- row satisfies the wider set, so the re-validation cannot fail. An old pod never writes 'book'.
-- Platform-scoped like the rest of signup_approvals (0027): outside tenant RLS.
-- FORWARD-ONLY. Replacing a CHECK takes ACCESS EXCLUSIVE (and re-validates the rows), so the same
-- fail-fast ceiling as 0107/0109/0120 rather than queueing every signup query behind a long reader.
SET LOCAL lock_timeout = '5s';

ALTER TABLE signup_approvals
  DROP CONSTRAINT IF EXISTS signup_approvals_source_check,
  ADD CONSTRAINT signup_approvals_source_check
    CHECK (source IS NULL OR source IN ('web', 'chat', 'app', 'invite', 'book'));
