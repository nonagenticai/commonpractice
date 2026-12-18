<script lang="ts">
	// Platform-onboarding coaching conversation. The signed-in user talks to the
	// Socratic coach configured on the agent platform (context `platform-onboarding`,
	// separate from the book-review coach and from the public website chat). CP mints
	// the short coaching JWT; the browser talks straight to the commonpractice-coaching
	// gateway with the same SSE reader contract as the book interview page.
	import { onMount, tick } from 'svelte';
	import {
		startCoachingSession,
		openCoachingSession,
		coachingBaseUrl,
		type CoachingStart
	} from '$lib/api/coaching';
	import * as m from '$lib/paraglide/messages';

	type Msg = {
		role: 'user' | 'assistant';
		content: string;
		failed?: boolean;
		/** The reader turn's idempotency key — reused on Retry so the gateway stores it once. */
		clientMsgId?: string;
	};

	let messages = $state<Msg[]>([]);
	let input = $state('');
	let busy = $state(false);
	let starting = $state(true);
	let startError = $state(false);
	let closed = $state(false);
	let sessionId = $state<string | null>(null);
	let sessionToken = $state<string | null>(null);
	let base = $state('');
	let listEl = $state<HTMLDivElement | null>(null);

	/** The gateway escapes real newlines to a literal "\n" inside SSE data frames. */
	function unescapeData(data: string): string {
		return data.replace(/\\n/g, '\n');
	}

	function newMsgId(): string {
		try {
			if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
		} catch {
			/* fall through */
		}
		return 'm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
	}

	async function scrollToBottom(smooth = false) {
		await tick();
		if (!listEl) return;
		listEl.scrollTo({ top: listEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
	}

	async function start() {
		starting = true;
		startError = false;
		try {
			const start: CoachingStart = await startCoachingSession();
			base = coachingBaseUrl(start.coaching_url);
			const session = await openCoachingSession(start);
			sessionId = session.session_id;
			sessionToken = session.session_token;
			const history = session.messages ?? [];
			messages = history.length
				? history.map((x) => ({ role: x.role, content: x.content }))
				: [{ role: 'assistant', content: session.opening_message ?? '' }];
			await scrollToBottom();
		} catch {
			startError = true;
		} finally {
			starting = false;
		}
	}

	async function runTurn(text: string, clientMsgId: string, assistant: Msg) {
		busy = true;
		assistant.failed = false;
		assistant.content = '';
		let raw = '';
		let failure = false;
		let unauthorized = false;
		let wasClosed = false;
		try {
			const headers: Record<string, string> = {
				'content-type': 'application/json',
				accept: 'text/event-stream'
			};
			if (sessionToken) headers.authorization = `Bearer ${sessionToken}`;
			const res = await fetch(`${base}/api/sessions/${encodeURIComponent(sessionId ?? '')}/messages`, {
				method: 'POST',
				headers,
				body: JSON.stringify({ message: text, client_msg_id: clientMsgId })
			});
			if (res.status === 401 || res.status === 404) {
				unauthorized = true;
				throw new Error('unauthorized');
			}
			if (res.status === 409) {
				let code: unknown = null;
				try {
					code = ((await res.json()) as { error?: unknown }).error;
				} catch {
					/* unreadable body: generic failure */
				}
				if (code === 'session_complete') {
					wasClosed = true;
					throw new Error('session_complete');
				}
				throw new Error('messages 409');
			}
			if (!res.ok || !res.body) throw new Error(`messages ${res.status}`);
			const reader = res.body.getReader();
			const decoder = new TextDecoder();
			let buffer = '';
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				let idx: number;
				while ((idx = buffer.indexOf('\n\n')) !== -1) {
					const rawFrame = buffer.slice(0, idx);
					buffer = buffer.slice(idx + 2);
					let event = 'message';
					const dataLines: string[] = [];
					for (const line of rawFrame.split('\n')) {
						if (line.startsWith('event:')) event = line.slice(6).trim();
						else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
					}
					const data = dataLines.join('\n');
					if (event === 'delta') {
						raw += unescapeData(data);
						assistant.content = raw;
						await scrollToBottom();
					} else if (event === 'error') {
						throw new Error(data || 'stream error');
					}
				}
			}
		} catch {
			failure = true;
		} finally {
			busy = false;
		}
		if (unauthorized) {
			// Session credential expired or the session is gone: restart the
			// exchange from CP (resumes the live conversation when it still exists).
			await start();
			return;
		}
		if (wasClosed) {
			closed = true;
			assistant.content = `${m.coaching_closed()}\n${m.coaching_closed_body()}`;
			return;
		}
		if (failure) {
			assistant.failed = true;
			if (!raw) assistant.content = m.coaching_reply_failed();
		}
	}

	async function send() {
		const text = input.trim();
		if (!text || busy || closed || !sessionId) return;
		input = '';
		const clientMsgId = newMsgId();
		const userMsg: Msg = { role: 'user', content: text };
		const assistant: Msg = { role: 'assistant', content: '', clientMsgId };
		messages.push(userMsg, assistant);
		await scrollToBottom(true);
		await runTurn(text, clientMsgId, assistant);
	}

	async function retry(userMsg: Msg, assistant: Msg) {
		if (busy || closed) return;
		// Same text, same client_msg_id: the gateway stores the reader's turn once
		// however many attempts the reply takes.
		await runTurn(userMsg.content, assistant.clientMsgId ?? newMsgId(), assistant);
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			void send();
		}
	}

	onMount(() => {
		void start();
	});
</script>

<div class="coaching-page">
	<header class="coaching-head">
		<div class="eyebrow">{m.coaching_role_coach()}</div>
		<h1>{m.coaching_title()}</h1>
		<p class="lede">{m.coaching_intro()}</p>
	</header>

	{#if starting}
		<div class="notice">{m.coaching_starting()}</div>
	{:else if startError}
		<div class="notice error" role="alert">
			<span>{m.coaching_start_failed()}</span>
			<button type="button" class="retry-btn" onclick={start}>{m.coaching_retry()}</button>
		</div>
	{:else}
		<div class="chat" bind:this={listEl}>
			{#each messages as msg, i (i)}
				<div class:user={msg.role === 'user'} class:assistant={msg.role === 'assistant'} class="msg-row">
					<div class="role">{msg.role === 'assistant' ? m.coaching_role_coach() : m.coaching_role_you()}</div>
					<div class="bubble" class:error={msg.failed}>{msg.content}</div>
					{#if msg.failed && msg.role === 'assistant' && i > 0}
						<button
							type="button"
							class="retry-btn"
							disabled={busy}
							onclick={() => retry(messages[i - 1] as Msg, msg)}
						>
							{m.coaching_retry()}
						</button>
					{/if}
				</div>
			{/each}
		</div>

		{#if !closed}
			<div class="composer">
				<textarea
					bind:value={input}
					placeholder={m.coaching_placeholder()}
					rows="2"
					disabled={busy}
					onkeydown={onKeydown}
				></textarea>
				<button type="button" class="send-btn" disabled={busy || !input.trim()} onclick={send}>
					{m.coaching_send()}
				</button>
			</div>
		{/if}
	{/if}
</div>

<style>
	.coaching-page {
		max-width: 760px;
		margin: 0 auto;
		padding: 24px 16px 64px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.coaching-head h1 {
		margin: 4px 0 8px;
		font-size: 1.6rem;
	}
	.lede {
		color: var(--c-muted, #64748b);
		margin: 0;
	}
	.eyebrow {
		font-size: 0.75rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--c-muted, #64748b);
	}
	.notice {
		padding: 16px;
		border-radius: 10px;
		background: var(--c-surface-2, #f8fafc);
		color: var(--c-muted, #64748b);
		display: flex;
		gap: 12px;
		align-items: center;
	}
	.notice.error {
		background: #fef2f2;
		color: #991b1b;
	}
	.chat {
		display: flex;
		flex-direction: column;
		gap: 14px;
		max-height: 60vh;
		overflow-y: auto;
		padding: 4px;
	}
	.msg-row {
		display: flex;
		flex-direction: column;
		gap: 4px;
		max-width: 85%;
	}
	.msg-row.user {
		align-self: flex-end;
		align-items: flex-end;
	}
	.msg-row.assistant {
		align-self: flex-start;
	}
	.role {
		font-size: 0.72rem;
		color: var(--c-muted, #64748b);
	}
	.bubble {
		white-space: pre-wrap;
		line-height: 1.55;
		padding: 10px 14px;
		border-radius: 12px;
		background: var(--c-surface-2, #f1f5f9);
		color: var(--c-text, #1e293b);
		overflow-wrap: anywhere;
	}
	.msg-row.user .bubble {
		background: #0d9488;
		color: #fff;
	}
	.bubble.error {
		border: 1px solid #fecaca;
	}
	.composer {
		display: flex;
		gap: 8px;
		align-items: flex-end;
		padding-top: 8px;
		border-top: 1px solid var(--c-border, #e2e8f0);
	}
	.composer textarea {
		flex: 1;
		resize: vertical;
		min-height: 44px;
		padding: 10px 12px;
		border-radius: 10px;
		border: 1px solid var(--c-border, #cbd5e1);
		font: inherit;
		background: var(--c-surface, #fff);
		color: var(--c-text, #1e293b);
	}
	.send-btn,
	.retry-btn {
		border: none;
		border-radius: 10px;
		padding: 10px 16px;
		font-weight: 600;
		cursor: pointer;
		background: #0d9488;
		color: #fff;
	}
	.retry-btn {
		align-self: flex-start;
		margin-top: 6px;
		background: var(--c-surface-2, #e2e8f0);
		color: var(--c-text, #1e293b);
		font-size: 0.85rem;
		padding: 6px 12px;
	}
	.send-btn:disabled,
	.retry-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
