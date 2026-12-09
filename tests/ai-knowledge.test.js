import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const knowledge = JSON.parse(
  await readFile(new URL('../ai/knowledge.json', import.meta.url), 'utf8'),
);

function assertTrimmedString(value, label, { min = 1, max } = {}) {
  assert.equal(typeof value, 'string', `${label} は文字列であること`);
  assert.equal(value, value.trim(), `${label} の前後に空白がないこと`);
  assert.ok(value.length >= min, `${label} は ${min} 文字以上であること`);
  if (max !== undefined) {
    assert.ok(value.length <= max, `${label} は ${max} 文字以下であること`);
  }
}

test('知識JSONのトップレベル項目と更新日が正しい', () => {
  assert.deepEqual(Object.keys(knowledge).sort(), ['items', 'updated_at', 'version']);
  assert.ok(Number.isInteger(knowledge.version), 'version は整数であること');
  assert.ok(knowledge.version >= 1, 'version は1以上であること');
  assert.match(knowledge.updated_at, /^\d{4}-\d{2}-\d{2}$/);

  const [year, month, day] = knowledge.updated_at.split('-').map(Number);
  const updatedAt = new Date(Date.UTC(year, month - 1, day));
  assert.equal(updatedAt.getUTCFullYear(), year, 'updated_at の年が実在すること');
  assert.equal(updatedAt.getUTCMonth(), month - 1, 'updated_at の月が実在すること');
  assert.equal(updatedAt.getUTCDate(), day, 'updated_at の日が実在すること');

  assert.ok(Array.isArray(knowledge.items), 'items は配列であること');
  assert.ok(knowledge.items.length > 0, 'items が空でないこと');
});

test('各知識項目の必須項目、本文長、keywordsが正しい', () => {
  const requiredKeys = ['id', 'keywords', 'source_title', 'source_url', 'text', 'title'];

  for (const item of knowledge.items) {
    assert.deepEqual(
      Object.keys(item).sort(),
      requiredKeys,
      `${item.id ?? '(idなし)'} の項目がスキーマどおりであること`,
    );
    assert.match(item.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'id は小文字ケバブケースであること');
    assertTrimmedString(item.title, `${item.id}.title`, { max: 80 });
    assertTrimmedString(item.text, `${item.id}.text`, { min: 30, max: 400 });
    assertTrimmedString(item.source_title, `${item.id}.source_title`, { max: 100 });

    assert.ok(Array.isArray(item.keywords), `${item.id}.keywords は配列であること`);
    assert.ok(item.keywords.length >= 2, `${item.id}.keywords は2件以上であること`);
    assert.ok(item.keywords.length <= 12, `${item.id}.keywords は12件以下であること`);
    for (const keyword of item.keywords) {
      assertTrimmedString(keyword, `${item.id}.keywords の各要素`, { max: 40 });
    }
    assert.equal(
      new Set(item.keywords.map(keyword => keyword.toLocaleLowerCase('ja-JP'))).size,
      item.keywords.length,
      `${item.id}.keywords に重複がないこと`,
    );
  }
});

test('知識項目のIDに重複がない', () => {
  const ids = knowledge.items.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('出典URLはすべて許可された出典ドメインのHTTPS URLである', () => {
  for (const item of knowledge.items) {
    assertTrimmedString(item.source_url, `${item.id}.source_url`);
    const url = new URL(item.source_url);
    assert.equal(url.protocol, 'https:', `${item.id}.source_url はHTTPSであること`);
    assert.ok(['sho5.org','hanshintigers.jp','m.hanshintigers.jp','score.hanshintigers.jp','i.japan-baseball.jp','www.daily.co.jp','www.sanspo.com','www.nikkansports.com'].includes(url.hostname), `${item.id}.source_url は許可された出典ドメインであること`);
    assert.equal(url.username, '', `${item.id}.source_url にユーザー名を含めないこと`);
    assert.equal(url.password, '', `${item.id}.source_url にパスワードを含めないこと`);
    assert.equal(url.port, '', `${item.id}.source_url にポートを含めないこと`);
    assert.equal(url.hash, '', `${item.id}.source_url にフラグメントを含めないこと`);
    assert.ok(url.pathname.startsWith('/'), `${item.id}.source_url のパスが / から始まること`);
  }
});

test('日次生成された動的知識を含み、件数とサイズが上限内である', async () => {
  const raw = await readFile(new URL('../ai/knowledge.json', import.meta.url), 'utf8');
  assert.ok(knowledge.items.length <= 96, 'items は96件以下であること');
  assert.ok(Buffer.byteLength(raw, 'utf8') <= 200 * 1024, 'knowledge.json は200KiB以下であること');
  assert.ok(
    knowledge.items.some(item => item.id === 'dynamic-season-results'),
    'シーズン成績の動的項目を含むこと',
  );
  assert.ok(
    knowledge.items.some(item => item.id.startsWith('dynamic-podcast-')),
    'Podcastの動的項目を含むこと',
  );
  assert.ok(
    knowledge.items.some(item => item.id.startsWith('dynamic-youtube-')),
    'YouTubeの動的項目を含むこと',
  );
  assert.equal(
    knowledge.items.filter(item => item.id.startsWith('x-archive-')).length,
    13,
    'X初期アーカイブ13項目を含むこと',
  );
});
