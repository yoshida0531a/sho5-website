import assert from 'node:assert/strict';
import { readFile} from 'node:fs/promises';
import test from 'node:test';

import {
assertInitialXArchiveSnapshot,
buildXArchiveKnowledge,
classifyXPosts,
} from '../scripts/build-x-archive-knowledge.js';

const posts = [
{
text: '谷端（二）',
userName: 'hanshintigersjp',
tweetUrl: 'https://x.com/hanshintigersjp/status/2094706410747752933',
createdAt: 'September 1, 2026 at 05:38PM',
},
{
text: '谷端将伍 3安打2打点',
userName: 'kazunatumi',
tweetUrl: 'https://x.com/kazunatumi/status/2093312030786875586',
createdAt: 'August 28, 2026 at 09:17PM',
},
];
const judgments = {
items: {
'2094706410747752933': { verdict: 'reject', reasons: ['report']},
'2093312030786875586': { verdict: 'reject', reasons: ['report']},
},
};

test('X投稿を公式・公開選別・判定結果で分類する', () => {
const summary = classifyXPosts(posts, judgments, [posts[1]]);
assert.equal(summary.posts, 2);
assert.deepEqual(summary.period, { from: '2026-08-28', to: '2026-09-01'});
assert.equal(summary.official_posts, 1);
assert.equal(summary.fan_posts, 1);
assert.equal(summary.public_selected_posts, 1);
assert.equal(summary.judged_posts, 2);
assert.equal(summary.unjudged_posts, 0);
});

test('代表投稿が欠けていればアーカイブ生成を失敗させる', () => {
assert.throws(
() => buildXArchiveKnowledge(posts, judgments, []),
/代表投稿がx-data\.txtにありません/,
);
});

test('生成済みXアーカイブは全投稿の集計と代表出典を持つ', async () => {
const archive = JSON.parse(
await readFile(new URL('../ai/knowledge-x-archive.json', import.meta.url), 'utf8'),
);
assert.equal(archive.source.posts, 3363);
assert.deepEqual(archive.source.period, { from: '2026-08-27', to: '2026-10-21'});
assert.equal(archive.source.official_posts, 19);
assert.equal(archive.source.public_selected_posts, 134);
assert.equal(archive.items.length, 13);
assert.equal(archive.source_posts.length, 43);
for (const item of archive.items) {
assert.match(item.text, /出典種別:/);
assert.equal(item.source_url, 'https://sho5.org/x.html');
}
for (const source of archive.source_posts) {
assert.match(source.date, /^\d{4}-\d{2}-\d{2}$/);
assert.match(source.url, /^https:\/\/x\.com\/[^/]+\/status\/\d+$/);
assert.ok(source.used_for.length > 0);
}
});

test('初期スナップショットと件数・期間が異なる入力では再生成を失敗させる', () => {
assert.doesNotThrow(() => assertInitialXArchiveSnapshot({
posts: 3363,
period: { from: '2026-08-27', to: '2026-10-21'},
}));
assert.throws(
() => assertInitialXArchiveSnapshot({
posts: 3364,
period: { from: '2026-08-27', to: '2026-10-21'},
}),
/初期スナップショットと異なります.*手作業キュレーションを更新/,
);
assert.throws(
() => assertInitialXArchiveSnapshot({
posts: 3364,
period: { from: '2026-08-27', to: '2026-10-22'},
}),
/初期スナップショットと異なります.*手作業キュレーションを更新/,
);
assert.throws(
() => assertInitialXArchiveSnapshot({
posts: 3363,
period: { from: '2026-08-26', to: '2026-10-21'},
}),
/初期スナップショットと異なります/,
);
});

test('検索語、訂正表現、体づくりの代表出典、投稿者保護の出典方針を保持する', async () => {
const archive = JSON.parse(
await readFile(new URL('../ai/knowledge-x-archive.json', import.meta.url), 'utf8'),
);
const byId = new Map(archive.items.map(item => [item.id, item]));
const lineups = byId.get('x-archive-official-lineups-2026-09');
for (const keyword of ['打順', '何番', '守備位置']) {
assert.ok(lineups.keywords.includes(keyword), keyword);
}
const timely = byId.get('x-archive-official-timely-hits-2026-09');
for (const keyword of ['二塁打', 'ツーベース', '9月5日', 'ロッテ戦', '打撃結果']) {
assert.ok(timely.keywords.includes(keyword), keyword);
}
assert.match(timely.text, /訂正前投稿を除外し、訂正後の投稿を採用/);
assert.doesNotMatch(timely.text, /訂正前投稿は重複/);

const bodyBuilding = archive.source_posts.find(
source => source.url.endsWith('/status/2104550183145275519'),
);
assert.ok(bodyBuilding);
assert.equal(bodyBuilding.date, '2026-09-28');
assert.deepEqual(bodyBuilding.used_for, ['x-archive-themes-expectations-concerns']);

const longHitPower = archive.source_posts.find(
source => source.url.endsWith('/status/2104539957503381712'),
);
assert.ok(longHitPower);
assert.equal(longHitPower.date, '2026-09-28');
assert.deepEqual(longHitPower.used_for, ['x-archive-themes-expectations-concerns']);
assert.equal(archive.source_posts.length, 43);

for (const item of archive.items) {
assert.equal(item.source_url, 'https://sho5.org/x.html');
assert.match(item.source_title, /投稿者保護のため個別投稿リンクなし/);
assert.doesNotMatch(item.source_url, /x\.com/);
}
});
