import assert from 'node:assert/strict';
import { readFile} from 'node:fs/promises';
import test from 'node:test';

import {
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
assert.ok(archive.source_posts.length >= 40);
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
