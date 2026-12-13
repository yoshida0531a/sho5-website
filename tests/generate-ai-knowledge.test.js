import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildKnowledge,
  generateKnowledge,
  parseDate,
  validateKnowledge,
} from '../scripts/generate-ai-knowledge.js';

const base = {
  version: 1,
  updated_at: '2026-12-08',
  items: [{
    id: 'base-item',
    title: '固定知識',
    text: 'これは日次生成で上書きされない固定知識のテスト項目です。十分な長さがあります。',
    keywords: ['固定知識', 'テスト'],
    source_title: 'Sho5 Fan Site',
    source_url: 'https://sho5.org/',
  }],
};

const results = {
  lastUpdated: '2026-12-08',
  farmSummary: {
    raw: {
      '試合': '101',
      '打率': '.231',
      '安打': '75',
      '二塁打': '16',
      '三塁打': '1',
      '本塁打': '0',
      '打点': '27',
      '四球': '23',
      '盗塁': '3',
      '出塁率': '.290',
      '得点圏': '.289',
    },
  },
  recentGames: Array.from({ length: 8 }, (_, index) => ({
    date: `12/${index + 1}`,
    gameKind: 'ファーム',
    opponent: `相手${index + 1}`,
    atBats: '4',
    hits: '2',
    homeRuns: '0',
    rbi: '1',
    battingResults: '中安、右安',
  })),
};

function datedItems(count, make) {
  return Array.from({ length: count }, (_, index) => make(index));
}

const episodes = datedItems(7, index => ({
  episode_id: `sho5-weekly-2026120${index + 1}`,
  title: `第${index + 1}回`,
  description: `第${index + 1}回の概要です。谷端将伍選手の最近の出来事を振り返ります。`,
  date: `2026-12-0${index + 1}`,
}));

const youtubeVideos = datedItems(12, index => ({
  title: `谷端将伍 動画${index + 1}`,
  description: `動画${index + 1}の概要です。`,
  url: `https://www.youtube.com/watch?v=video${index + 1}`,
  publishedAt: `December ${index + 1}, 2026 at 10:00AM`,
}));

const xPosts = datedItems(12, index => ({
  text: `谷端選手への応援投稿${index + 1}です。`,
  userName: `fan${index + 1}`,
  tweetUrl: `https://x.com/fan${index + 1}/status/${index + 1}`,
  createdAt: `December ${index + 1}, 2026 at 10:00AM`,
}));

const bluesky = {
  fetchedAt: '2026-12-08T00:00:00.000Z',
  posts: datedItems(12, index => ({
    text: `谷端選手へのBluesky投稿${index + 1}です。`,
    handle: `fan${index + 1}.bsky.social`,
    displayName: `fan${index + 1}`,
    postUrl: `https://bsky.app/profile/fan${index + 1}/post/${index + 1}`,
    createdAt: `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00.000Z`,
  })),
};

function build(overrides = {}) {
  return buildKnowledge({
    base,
    results,
    xPosts,
    youtubeVideos,
    bluesky,
    episodes,
    updatedAt: '2026-12-09',
    ...overrides,
  });
}

test('英語日付とISO日付を解釈できる', () => {
  assert.equal(parseDate('December 9, 2026 at 10:00AM').getUTCFullYear(), 2026);
  assert.equal(parseDate('2026-12-09T10:00:00.000Z').getUTCDate(), 9);
  assert.equal(parseDate('not a date'), null);
});

test('秒なしのタイムゾーンなしISO日時を日本時間として解釈する', () => {
  assert.equal(
    parseDate('2026-12-01T10:00').toISOString(),
    '2026-12-01T01:00:00.000Z',
  );
  assert.equal(
    parseDate('2026-12-01 10:00').toISOString(),
    '2026-12-01T01:00:00.000Z',
  );
});

test('タイムゾーンなし日時は実行環境によらず日本時間として解釈する', () => {
  // 21:24 JST is 12:24 UTC on the same calendar day. Under TZ=UTC the old
  // Date.parse behaviour displayed this as 2026/5/9 in Japan.
  assert.equal(
    parseDate('May 8, 2026 at 09:24PM').toISOString(),
    '2026-05-08T12:24:00.000Z',
  );
  assert.equal(
    parseDate('May 8, 2026 at 12:30AM').toISOString(),
    '2026-05-07T15:30:00.000Z',
  );
  assert.equal(
    parseDate('2026-05-08T21:24:00').toISOString(),
    '2026-05-08T12:24:00.000Z',
  );

  const knowledge = build({
    youtubeVideos: [{
      title: '谷端将伍 動画',
      channel: '',
      description: '',
      url: 'https://www.youtube.com/watch?v=date-boundary',
      publishedAt: 'May 8, 2026 at 09:24PM',
    }],
    xPosts: [{
      text: '谷端選手への応援投稿です。',
      userName: 'fan',
      tweetUrl: 'https://x.com/fan/status/date-boundary',
      createdAt: 'May 8, 2026 at 09:24PM',
    }],
  });
  const youtube = knowledge.items.find(item => item.id.startsWith('dynamic-youtube-'));
  const x = knowledge.items.find(item => item.id.startsWith('dynamic-x-'));
  assert.match(youtube.text, /2026\/5\/8公開/);
  assert.doesNotMatch(youtube.text, /2026\/5\/9公開/);
  assert.match(x.text, /2026\/5\/8に/);
});

test('固定知識と動的知識を結合し、成績数値と最終更新日を含む', () => {
  const knowledge = build();
  assert.equal(knowledge.items[0].id, 'base-item');
  const stats = knowledge.items.find(item => item.id === 'dynamic-season-results');
  assert.match(stats.text, /2026-12-08/);
  assert.match(stats.text, /打率\.231/);
  assert.match(stats.text, /安打75/);
  assert.match(stats.text, /打点27/);
});

test('動的項目の件数上限と新しい順選択が正しい', () => {
  const knowledge = build();
  const byPrefix = prefix => knowledge.items.filter(item => item.id.startsWith(prefix));
  assert.equal(byPrefix('dynamic-recent-game-').length, 6);
  assert.equal(byPrefix('dynamic-podcast-').length, 5);
  assert.equal(byPrefix('dynamic-youtube-').length, 4);
  assert.equal(byPrefix('dynamic-x-reaction-').length, 5);
  assert.equal(byPrefix('dynamic-bluesky-reaction-').length, 10);
  assert.match(byPrefix('dynamic-podcast-')[0].title, /第7回/);
  assert.match(byPrefix('dynamic-youtube-')[0].title, /動画12/);
  assert.match(byPrefix('dynamic-x-reaction-')[0].text, /応援投稿12/);
  assert.match(byPrefix('dynamic-bluesky-reaction-')[0].text, /Bluesky投稿12/);
  assert.ok(knowledge.items.length <= 96);
});

test('X初期アーカイブは日次生成でも保持される', () => {
  const archiveItem = {
    id: 'x-archive-overview',
    title: 'X投稿アーカイブの概要',
    text: '【出典種別: Xアーカイブ概要】過去のX投稿を圧縮した初期知識です。公式投稿以外は事実として断定しません。',
    keywords: ['Xアーカイブ', 'X投稿'],
    source_title: 'X Updates - Shogo Fan Site',
    source_url: 'https://sho5.org/x.html',
  };
  const knowledge = build({ xArchiveItems: [archiveItem] });
  assert.deepEqual(
    knowledge.items.find(item => item.id === 'x-archive-overview'),
    archiveItem,
  );
});

test('XとBlueskyはファン反応として区別される', () => {
  const knowledge = build();
  for (const item of knowledge.items.filter(item => item.id.includes('-reaction-'))) {
    assert.match(item.title, /ファン反応/);
    assert.match(item.text, /出典種別: (X|Bluesky)投稿（ファン反応）/);
    assert.match(item.text, /投稿者の主張であり、確認済みの事実ではありません/);
  }
  for (const item of knowledge.items.filter(item => item.id.startsWith('dynamic-youtube-'))) {
    assert.match(item.text, /出典種別: YouTube動画（投稿者の主張）/);
    assert.match(item.text, /確認済みの事実として断定できません/);
  }
});

test('日次ファン反応から投稿者名とメンションを除く', () => {
  const knowledge = build({
    xPosts: [{
      text: '@mentioned_account secret_fan 谷端選手への応援です。＠another_account',
      userName: 'secret_fan',
      tweetUrl: 'https://x.com/secret_fan/status/1',
      createdAt: 'December 12, 2026 at 10:00AM',
    }],
    bluesky: {
      fetchedAt: '2026-12-08T00:00:00.000Z',
      posts: [{
        text: '@mentioned.example secret-name 谷端選手への応援です。',
        handle: 'secret.example',
        displayName: 'secret-name',
        postUrl: 'https://bsky.app/profile/secret.example/post/1',
        createdAt: '2026-12-12T10:00:00.000Z',
      }],
    },
  });
  const reactions = knowledge.items.filter(item => item.id.includes('-reaction-'));
  assert.equal(reactions.length, 2);
  for (const item of reactions) {
    assert.doesNotMatch(item.text, /secret_fan|secret-name|secret\.example|mentioned|another_account|[@＠]/);
    assert.match(item.text, /谷端選手への応援です/);
  }
  assert.equal(
    reactions.find(item => item.id.startsWith('dynamic-x-')).source_url,
    'https://sho5.org/x.html',
  );
});

test('公式・報道系候補YouTubeと公式Xを優先し、釣りタイトルと重複を除く', () => {
  const knowledge = build({
    youtubeVideos: [
      { title: '谷端将伍 衝撃速報', description: '', url: 'https://www.youtube.com/watch?v=clickbait', publishedAt: 'December 12, 2026 at 10:00AM' },
      { title: '【ハイライト】谷端将伍が適時打', channel: '', description: '', url: 'https://www.youtube.com/watch?v=highlight', publishedAt: 'December 1, 2026 at 10:00AM' },
      { title: '【ハイライト】谷端将伍が適時打 #阪神', channel: '', description: '', url: 'https://www.youtube.com/watch?v=duplicate', publishedAt: 'December 2, 2026 at 10:00AM' },
    ],
    xPosts: [
      { text: '公式発表です。', userName: 'TigersDreamlink', tweetUrl: 'https://x.com/TigersDreamlink/status/1', createdAt: 'December 1, 2026 at 10:00AM' },
      ...xPosts,
    ],
  });
  const youtube = knowledge.items.filter(item => item.id.startsWith('dynamic-youtube-'));
  assert.equal(youtube.length, 1);
  assert.match(youtube[0].text, /YouTube公式・報道系候補動画/);
  assert.match(youtube[0].text, /チャンネル情報がないため、公式確認済みではありません/);
  assert.doesNotMatch(youtube[0].text, /YouTube公式・報道系動画/);
  assert.ok(youtube[0].keywords.includes('公式・報道系候補動画'));
  const official = knowledge.items.find(item => item.id.startsWith('dynamic-x-official-'));
  assert.match(official.text, /X公式アカウント投稿/);
});

test('直近試合は入力順によらず日付の新しい順に選ばれる', () => {
  const shuffled = {
    ...results,
    recentGames: [results.recentGames[2], results.recentGames[7], results.recentGames[0],
      results.recentGames[5], results.recentGames[1], results.recentGames[6],
      results.recentGames[3], results.recentGames[4]],
  };
  const knowledge = build({ results: shuffled });
  const games = knowledge.items.filter(item => item.id.startsWith('dynamic-recent-game-'));
  assert.equal(games.length, 6);
  assert.match(games[0].title, /12\/8/);
  assert.match(games.at(-1).title, /12\/3/);
});

test('重複ID、出典URL、本文長、項目数を検証する', () => {
  const knowledge = build();
  assert.throws(
    () => validateKnowledge({ ...knowledge, items: [...knowledge.items, knowledge.items[0]] }),
    /重複/,
  );
  assert.throws(
    () => validateKnowledge({
      ...knowledge,
      items: [{ ...knowledge.items[0], source_url: 'https://example.com/' }],
    }),
    /許可された出典ドメイン/,
  );
  for (const source_url of [
    'https://x.com/example/status/1',
    'https://sho5.org.evil.example/',
    'https://user:pass@sho5.org/',
    'https://sho5.org:8443/',
    'https://sho5.org/#section',
  ]) {
    assert.throws(
      () => validateKnowledge({
        ...knowledge,
        items: [{ ...knowledge.items[0], source_url }],
      }),
      /許可された出典ドメイン/,
      source_url,
    );
  }
  assert.throws(
    () => validateKnowledge({
      ...knowledge,
      items: [{ ...knowledge.items[0], text: '短い' }],
    }),
    /text/,
  );
  assert.throws(
    () => validateKnowledge({
      ...knowledge,
      items: Array.from({ length: 97 }, (_, index) => ({
        ...knowledge.items[0],
        id: `item-${index}`,
      })),
    }),
    /96 件以下/,
  );
});

async function writeFixture(rootDir, { brokenResults = false } = {}) {
  await mkdir(path.join(rootDir, 'ai'), { recursive: true });
  await mkdir(path.join(rootDir, 'data'), { recursive: true });
  await writeFile(path.join(rootDir, 'ai/knowledge-base.json'), JSON.stringify(base));
  await writeFile(
    path.join(rootDir, 'data/results.json'),
    brokenResults ? '{broken' : JSON.stringify(results),
  );
  await writeFile(path.join(rootDir, 'data/x-public.json'), JSON.stringify(xPosts));
  await writeFile(path.join(rootDir, 'data/youtube-public.json'), JSON.stringify(youtubeVideos));
  await writeFile(path.join(rootDir, 'data/bluesky-public.json'), JSON.stringify(bluesky));
}

test('入力破損時は既存knowledge.jsonを上書きしない', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-knowledge-'));
  await writeFixture(rootDir, { brokenResults: true });
  const existing = `${JSON.stringify(build(), null, 2)}\n`;
  await writeFile(path.join(rootDir, 'ai/knowledge.json'), existing);

  await assert.rejects(
    generateKnowledge({
      rootDir,
      fetchImpl: async () => ({ ok: true, json: async () => episodes }),
      now: new Date('2026-12-09T00:00:00.000Z'),
    }),
    /JSONが壊れています/,
  );
  assert.equal(await readFile(path.join(rootDir, 'ai/knowledge.json'), 'utf8'), existing);
});

test('内容不変時はupdated_atだけの差分を出さない', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-knowledge-'));
  await writeFixture(rootDir);
  const fetchImpl = async () => ({ ok: true, json: async () => episodes });

  const first = await generateKnowledge({
    rootDir,
    fetchImpl,
    now: new Date('2026-12-09T00:00:00.000Z'),
  });
  const firstText = await readFile(path.join(rootDir, 'ai/knowledge.json'), 'utf8');
  const second = await generateKnowledge({
    rootDir,
    fetchImpl,
    now: new Date('2026-12-10T00:00:00.000Z'),
  });

  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(await readFile(path.join(rootDir, 'ai/knowledge.json'), 'utf8'), firstText);
});

test('Podcast取得失敗時は既存のPodcast知識を保持する', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-knowledge-'));
  await writeFixture(rootDir);
  const existing = build();
  await writeFile(path.join(rootDir, 'ai/knowledge.json'), `${JSON.stringify(existing, null, 2)}\n`);

  const result = await generateKnowledge({
    rootDir,
    fetchImpl: async () => { throw new Error('offline'); },
    now: new Date('2026-12-09T00:00:00.000Z'),
  });
  const podcastIds = result.knowledge.items
    .filter(item => item.id.startsWith('dynamic-podcast-'))
    .map(item => item.id);
  assert.deepEqual(
    podcastIds,
    existing.items.filter(item => item.id.startsWith('dynamic-podcast-')).map(item => item.id),
  );
  assert.equal(result.knowledge.items.some(item => item.id === 'dynamic-season-results'), true);
});

test('Podcast取得失敗時、既存knowledge.jsonがなければ書き込まず失敗する', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-knowledge-'));
  await writeFixture(rootDir);
  await assert.rejects(
    generateKnowledge({
      rootDir,
      fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      now: new Date('2026-12-09T00:00:00.000Z'),
    }),
    /保持できる既存/,
  );
  await assert.rejects(readFile(path.join(rootDir, 'ai/knowledge.json'), 'utf8'), /ENOENT/);
});

test('Podcast取得失敗時、既存knowledge.jsonが壊れていれば上書きしない', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-knowledge-'));
  await writeFixture(rootDir);
  await writeFile(path.join(rootDir, 'ai/knowledge.json'), '{broken');
  await assert.rejects(
    generateKnowledge({
      rootDir,
      fetchImpl: async () => { throw new Error('offline'); },
      now: new Date('2026-12-09T00:00:00.000Z'),
    }),
    /JSONが壊れています/,
  );
  assert.equal(await readFile(path.join(rootDir, 'ai/knowledge.json'), 'utf8'), '{broken');
});

test('既存knowledge.jsonの読み取り異常を欠損と誤認して上書きしない', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-existing-unreadable-'));
  await writeFixture(rootDir);
  const outputPath = path.join(rootDir, 'ai/knowledge.json');
  // A directory at the output path produces EISDIR on read. It must not be
  // treated like ENOENT and replaced by a newly generated file.
  await mkdir(outputPath);

  await assert.rejects(
    generateKnowledge({
      rootDir,
      fetchImpl: async () => ({ ok: true, json: async () => episodes }),
      now: new Date('2026-12-09T00:00:00.000Z'),
    }),
    /ai\/knowledge\.json を読み込めません/,
  );
  assert.equal((await stat(outputPath)).isDirectory(), true);
});

test('Xアーカイブ欠損だけを任意とし、破損・読み取り不能では失敗する', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => episodes });
  const now = new Date('2026-12-09T00:00:00.000Z');

  const missingRoot = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-archive-missing-'));
  await writeFixture(missingRoot);
  const missing = await generateKnowledge({ rootDir: missingRoot, fetchImpl, now });
  assert.equal(missing.knowledge.items.some(item => item.id.startsWith('x-archive-')), false);

  const brokenRoot = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-archive-broken-'));
  await writeFixture(brokenRoot);
  await writeFile(path.join(brokenRoot, 'ai/knowledge-x-archive.json'), '{broken');
  await assert.rejects(
    generateKnowledge({ rootDir: brokenRoot, fetchImpl, now }),
    /knowledge-x-archive\.json のJSONが壊れています/,
  );

  const unreadableRoot = await mkdtemp(path.join(os.tmpdir(), 'sho5ai-archive-unreadable-'));
  await writeFixture(unreadableRoot);
  // A directory at the archive path produces EISDIR, standing in for
  // permission/configuration errors that must not be treated as absence.
  await mkdir(path.join(unreadableRoot, 'ai/knowledge-x-archive.json'));
  await assert.rejects(
    generateKnowledge({ rootDir: unreadableRoot, fetchImpl, now }),
    /knowledge-x-archive\.json を読み込めません/,
  );
});
