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
  trimRequestHistory,
  unknownAnswerMessage,
  UNKNOWN_GUIDANCE,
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

test('送信履歴は直近4件・合計1000文字へ切り詰め、最新質問を必ず含める', () => {
  const history = [
    { role: 'user', content: 'あ'.repeat(400) },
    { role: 'assistant', content: 'い'.repeat(300) },
    { role: 'user', content: 'う'.repeat(200) },
  ];
  // Exactly 1,000 chars in total: everything is kept.
  const exact = trimRequestHistory([...history, { role: 'user', content: 'え'.repeat(100) }]);
  assert.equal(exact.length, 4);
  assert.equal(exact.reduce((sum, m) => sum + m.content.length, 0), 1000);
  // One char over: the oldest message is dropped.
  const over = trimRequestHistory([...history, { role: 'user', content: 'え'.repeat(101) }]);
  assert.equal(over.length, 3);
  assert.equal(over[0].content, 'い'.repeat(300));

  // 500-char latest question: older history is dropped from the oldest side
  // until the total fits in 1,000 chars.
  const trimmed = trimRequestHistory([
    ...history,
    { role: 'user', content: 'え'.repeat(500) },
  ]);
  assert.equal(trimmed.at(-1).content, 'え'.repeat(500));
  assert.ok(trimmed.reduce((sum, m) => sum + m.content.length, 0) <= 1000);
  assert.equal(trimmed[0].content, 'い'.repeat(300));

  // More than 4 messages: only the latest 4 are sent.
  const many = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: `message ${i}`,
  }));
  many.push({ role: 'user', content: '最新の質問' });
  const latest4 = trimRequestHistory(many);
  assert.equal(latest4.length, 4);
  assert.equal(latest4.at(-1).content, '最新の質問');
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
  assert.match(html, /<title>Sho5 AI<\/title>/);
  assert.match(html, /<header>Sho5 AI<\/header>/);
  assert.match(html, /class="container"/);
  assert.match(html, /class="card chat-card"/);
  const htmlWithoutSeoMetadata = html
    .replace(/<link rel="canonical"[^>]*>/, '')
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
  assert.doesNotMatch(htmlWithoutSeoMetadata, /https?:\/\//);
  assert.doesNotMatch(`${html}\n${script}`, /localStorage|sessionStorage|document\.cookie/);
  assert.doesNotMatch(html, /token|トークン/i);
});

test('質問例ボタンは6件で、押すとそのまま送信し会話開始後に隠れる', () => {
  const questions = [
    '谷端将伍選手のプロフィールを教えて',
    '大学時代はどんな成績だった？',
    '一軍デビューはいつ？',
    '2026年のファーム成績は？',
    'Xではどんな話題が多かった？',
    '最近のラジオでは何を話した？',
  ];
  assert.equal((html.match(/class="chat-suggestion"/g) ?? []).length, 6);
  for (const question of questions) {
    assert.ok(html.includes(`data-question="${question}">${question}</button>`));
    assert.equal(normalizeQuestion(question), question);
  }
  assert.match(html, /id="chat-suggestions" class="chat-suggestions" aria-label="質問例"/);
  assert.match(html, /<p class="chat-suggestions-label">example<\/p>\s*<button class="chat-suggestion"/);
  assert.match(html, /\.chat-suggestions-label \{[^}]*color: #666;[^}]*font-size: 12px;/s);
  assert.match(html, /\.chat-suggestion \{[^}]*min-height: 44px;[^}]*background: #d7deeb;/s);
  assert.match(html, /\.chat-suggestions\[hidden\] \{ display: none; \}/);
  assert.match(html, /<\/form>\s*<p class="chat-privacy-note">送信した内容はAIの学習に使用しません<\/p>/);
  assert.match(html, /\.chat-privacy-note \{[^}]*color: #666;[^}]*font-size: 11px;/s);
  assert.match(script, /input\.value = button\.dataset\.question \?\? '';\s*form\.requestSubmit\(\);/);
  assert.match(script, /if \(sending\) return;\s*input\.value = button\.dataset\.question/);
  assert.match(script, /button\.disabled = true;[\s\S]*suggestionsEl\.hidden = true;/);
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

test('「分かりません。」は次の質問例への案内に置き換わる', () => {
  assert.equal(unknownAnswerMessage('分かりません。'), UNKNOWN_GUIDANCE);
  assert.equal(unknownAnswerMessage(' 分かりません。 '), UNKNOWN_GUIDANCE);
  assert.equal(unknownAnswerMessage('谷端選手は…'), null);
  assert.match(UNKNOWN_GUIDANCE, /掲載情報だけでは/);
  assert.match(script, /guidance && suggestionsEl[\s\S]*suggestionsEl\.hidden = false;/);
});

test('Xページからの導線は質問を入力欄に入れるだけで自動送信しない', () => {
  const xhtml = readFileSync(new URL('../x.html', import.meta.url), 'utf8');
  assert.match(xhtml, /href="sho5ai\.html\?q=[^"]+"/);
  assert.match(xhtml, /Sho5 AIに聞いてみよう/);
  assert.match(script, /URLSearchParams[\s\S]*get\('q'\)/);
  assert.doesNotMatch(script, /preset[\s\S]{0,120}requestSubmit/);
});

test('XページはPoppinsと共通フォントCSSを使いWorkerへpreconnectする', () => {
  const xhtml = readFileSync(new URL('../x.html', import.meta.url), 'utf8');
  assert.match(xhtml, /fonts\.googleapis\.com.*Poppins/);
  assert.doesNotMatch(xhtml, /Noto\+Sans\+JP/);
  assert.match(xhtml, /css\/typography\.css/);
  assert.match(xhtml, /<link rel="preconnect" href="https:\/\/twitter-to-line\.chjqnfv62h\.workers\.dev" crossorigin>/);
  assert.match(xhtml, /font-family: var\(--font-site\);/);
});
