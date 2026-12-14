// sho5ai chat page.
//
// Inference is behind a small provider boundary: a provider only needs
// `reply(messages) -> Promise<{ answer, sources? }>`. The default provider
// calls the same-origin API. A future provider can try a small WebGPU model
// on capable devices and fall back to the server API, without changing the
// UI. No model is downloaded by this page.

export const MAX_INPUT_LENGTH = 500;
export const MAX_HISTORY_MESSAGES = 20;
// The Worker accepts only the latest 4 messages / 1,000 chars in total.
// Display history stays at 20; only the request payload is trimmed.
export const MAX_REQUEST_MESSAGES = 4;
export const MAX_REQUEST_CHARS = 1000;
export const API_TIMEOUT_MS = 30000;
export const OFFLINE_MESSAGE = 'Sho5 AIは現在利用できません。時間をおいて、もう一度お試しください。';
export const UNKNOWN_ANSWER = '分かりません。';
export const UNKNOWN_GUIDANCE = 'このサイトの掲載情報だけでは、質問への回答を確認できませんでした。\n\n下の質問例なら回答できるかもしれません。プロフィール・大学時代・成績・Xの話題・ラジオなどについて聞いてみてください。';

export function unknownAnswerMessage(answer) {
  return typeof answer === 'string' && answer.trim() === UNKNOWN_ANSWER ? UNKNOWN_GUIDANCE : null;
}

export function normalizeQuestion(value) {
  const question = String(value ?? '').trim();
  if (!question || question.length > MAX_INPUT_LENGTH) return null;
  return question;
}

export function trimHistory(messages, limit = MAX_HISTORY_MESSAGES) {
  const valid = (Array.isArray(messages) ? messages : [])
    .filter(message =>
      message &&
      (message.role === 'user' || message.role === 'assistant') &&
      typeof message.content === 'string' &&
      message.content.trim() !== '',
    )
    .map(message => ({ role: message.role, content: message.content }));
  return valid.slice(-limit);
}

export function trimRequestHistory(messages) {
  const valid = trimHistory(messages);
  const selected = [];
  let totalChars = 0;
  for (let index = valid.length - 1; index >= 0; index -= 1) {
    if (selected.length >= MAX_REQUEST_MESSAGES) break;
    const message = valid[index];
    // Always keep the latest message (a question is at most 500 chars);
    // drop older history first once the total would exceed the limit.
    if (selected.length > 0 && totalChars + message.content.length > MAX_REQUEST_CHARS) break;
    selected.unshift(message);
    totalChars += message.content.length;
  }
  return selected;
}

export function safeSourceUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return url.href;
}

export function parseChatResponse(data) {
  if (!data || typeof data.answer !== 'string' || data.answer.trim() === '') {
    throw new Error('Invalid chat response');
  }
  const sources = [];
  if (Array.isArray(data.sources)) {
    for (const source of data.sources.slice(0, 10)) {
      const url = safeSourceUrl(source?.url);
      if (!url) continue;
      const title = typeof source.title === 'string' && source.title.trim() !== ''
        ? source.title.trim().slice(0, 200)
        : url;
      sources.push({ title, url });
    }
  }
  return { answer: data.answer, sources };
}

export function createApiChatProvider({
  endpoint = '/api/sho5ai/chat',
  fetchImpl = globalThis.fetch,
  timeoutMs = API_TIMEOUT_MS,
} = {}) {
  return {
    async reply(messages) {
      if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages: trimRequestHistory(messages) }),
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (!response?.ok) throw new Error(`Chat API failed: ${response?.status ?? 'unknown'}`);
        return parseChatResponse(await response.json());
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function appendMessage(container, role, content, sources = []) {
  const message = document.createElement('div');
  message.className = `chat-message chat-message-${role}`;

  const text = document.createElement('span');
  text.textContent = content;
  message.append(text);

  if (sources.length > 0) {
    const list = document.createElement('ul');
    list.className = 'chat-sources';
    for (const source of sources) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = source.url;
      link.textContent = source.title;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      item.append(link);
      list.append(item);
    }
    message.append(list);
  }

  container.append(message);
  container.scrollTop = container.scrollHeight;
  return message;
}

export function initSho5aiChat({ provider = createApiChatProvider() } = {}) {
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const submit = document.getElementById('chat-submit');
  const messagesEl = document.getElementById('chat-messages');
  const suggestionsEl = document.getElementById('chat-suggestions');
  const statusEl = document.getElementById('chat-status');
  if (!form || !input || !submit || !messagesEl || !statusEl) return;

  // A link from another page (e.g. the X page) may preset a question via
  // ?q=...; it is only filled in, never sent automatically.
  try {
    const preset = normalizeQuestion(new URLSearchParams(globalThis.location?.search ?? '').get('q'));
    if (preset) input.value = preset;
  } catch { /* no preset */ }

  // Conversation history lives only in this in-memory array.
  let history = [];
  let sending = false;

  for (const button of suggestionsEl?.querySelectorAll('.chat-suggestion') ?? []) {
    button.addEventListener('click', () => {
      if (sending) return;
      input.value = button.dataset.question ?? '';
      form.requestSubmit();
    });
  }

  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    form.requestSubmit();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending) return;

    const question = normalizeQuestion(input.value);
    if (!question) {
      statusEl.textContent = input.value.trim() === '' ? '' : '質問が長すぎます。';
      input.focus();
      return;
    }

    sending = true;
    input.disabled = true;
    submit.disabled = true;
    if (suggestionsEl) {
      for (const button of suggestionsEl.querySelectorAll('.chat-suggestion')) {
        button.disabled = true;
      }
      suggestionsEl.hidden = true;
    }
    statusEl.textContent = '送信中…';
    appendMessage(messagesEl, 'user', question);
    input.value = '';

    const requestMessages = trimHistory([...history, { role: 'user', content: question }]);
    try {
      const result = parseChatResponse(await provider.reply(requestMessages));
      const guidance = unknownAnswerMessage(result.answer);
      appendMessage(messagesEl, 'assistant', guidance ?? result.answer, result.sources);
      if (guidance && suggestionsEl) {
        // Offer the example questions again so an unanswered question leads
        // to a next one instead of a dead end.
        suggestionsEl.hidden = false;
        for (const button of suggestionsEl.querySelectorAll('.chat-suggestion')) {
          button.disabled = false;
        }
      }
      history = trimHistory([...requestMessages, { role: 'assistant', content: result.answer }]);
      statusEl.textContent = '';
    } catch {
      statusEl.textContent = OFFLINE_MESSAGE;
      if (input.value === '') input.value = question;
    } finally {
      sending = false;
      input.disabled = false;
      submit.disabled = false;
      input.focus();
    }
  });
}

if (typeof document !== 'undefined') {
  initSho5aiChat();
}
