import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createApiChatProvider,
  MAX_INPUT_LENGTH,
  normalizeQuestion,
  parseChatResponse,
  safeSourceUrl,
  trimHistory,
} from '../js/sho5ai.js';

const html = readFileSync(new URL('../sho5ai.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('../js/sho5ai.js', import.meta.url), 'utf8');

test('空文字と長すぎる質問は送信対象にしない', () => {
  assert.equal(MAX_INPUT_LENGTH, 500);
  assert.match(html, /maxlength="500"/);
  assert.equal(normalizeQuestion('  '), null);
  assert.equal(normalizeQuestion('あ'.repeat(500)), 'あ'.repeat(500));
  assert.equal(normalizeQuestion('あ'.repeat(501)), null);
  assert.equal(normalizeQuestion('  谷端選手について教えて  '), '谷端選手について教えて');
});

test('履歴はuser/assistantだけを直近20件に制限する', () => {
  const messages = Array.from({ length: 25 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: `message ${i}`,
  }));
  messages.push({ role: 'system', content: 'ignore' });
  const trimmed = trimHistory(messages);
  assert.equal(trimmed.length, 20);
  assert.equal(trimmed[0].content, 'message 5');
  assert.equal(trimmed.at(-1).content, 'message 24');
});

test('出典リンクは認証情報なしのhttpsだけを許可する', () => {
  assert.equal(safeSourceUrl('https://sho5.org/results.html'), 'https://sho5.org/results.html');
  assert.equal(safeSourceUrl('http://sho5.org/'), null);
  assert.equal(safeSourceUrl('javascript:alert(1)'), null);
  assert.equal(safeSourceUrl('https://user:pass@sho5.org/'), null);
});

test('応答はanswer必須で、不正な出典を除外する', () => {
  assert.deepEqual(parseChatResponse({
    answer: '回答',
    sources: [
      { title: 'Results', url: 'https://sho5.org/results.html' },
      { title: 'bad', url: 'http://example.com/' },
    ],
  }), {
    answer: '回答',
    sources: [{ title: 'Results', url: 'https://sho5.org/results.html' }],
  });
  assert.throws(() => parseChatResponse({ sources: [] }), /Invalid chat response/);
  assert.throws(() => parseChatResponse({ answer: ' ' }), /Invalid chat response/);
});

test('API providerは同一オリジン契約で履歴を送る', async () => {
  let request;
  const provider = createApiChatProvider({
    fetchImpl: async (endpoint, options) => {
      request = { endpoint, options };
      return { ok: true, status: 200, json: async () => ({ answer: 'こんにちは' }) };
    },
  });
  const result = await provider.reply([{ role: 'user', content: '質問' }]);
  assert.equal(result.answer, 'こんにちは');
  assert.equal(request.endpoint, '/api/sho5ai/chat');
  assert.equal(request.options.method, 'POST');
  assert.deepEqual(JSON.parse(request.options.body), {
    messages: [{ role: 'user', content: '質問' }],
  });
});

test('API providerは404や不正応答を失敗として扱う', async () => {
  const notFound = createApiChatProvider({
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  await assert.rejects(() => notFound.reply([{ role: 'user', content: '質問' }]), /404/);

  const invalid = createApiChatProvider({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  await assert.rejects(() => invalid.reply([{ role: 'user', content: '質問' }]), /Invalid/);
});

test('ページは共通CSSを使い、保存や外部依存を持たない', () => {
  assert.match(html, /<link rel="stylesheet" href="css\/site\.css">/);
  assert.match(html, /class="top-link"/);
  assert.match(html, /<header>sho5ai<\/header>/);
  assert.match(html, /class="container"/);
  assert.match(html, /class="card chat-card"/);
  assert.doesNotMatch(html, /https?:\/\//);
  assert.doesNotMatch(`${html}\n${script}`, /localStorage|sessionStorage|document\.cookie/);
  assert.doesNotMatch(html, /token|トークン/i);
});

test('キーボード表示時の低いviewportでも入力欄を押し出さない', () => {
  for (const selector of ['main\\.container', '\\.chat-card', '\\.chat-messages']) {
    assert.match(html, new RegExp(`${selector} \\{[^}]*min-height: 0;`));
  }
  assert.match(html, /body \{[^}]*height: 100dvh;/);
  assert.doesNotMatch(html, /body \{[^}]*min-height: 100dvh;/);
  assert.doesNotMatch(html, /\.chat-messages \{[^}]*min-height: 240px;/);
});

test('表示はtextContentを使い、推論先はprovider境界で分離されている', () => {
  assert.match(script, /textContent = content/);
  assert.doesNotMatch(script, /innerHTML/);
  assert.match(script, /createApiChatProvider/);
  assert.match(script, /provider\.reply\(requestMessages\)/);
});
