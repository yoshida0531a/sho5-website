import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EPISODES_URL = 'https://sho5.org/podcast/episodes.json';
// The Worker accepts at most 300 items / 256KiB. Keep the generated file
// comfortably below both limits while leaving room for the curated X
// archive plus the daily dynamic items.
const MAX_ITEMS = 96;
const MAX_BYTES = 200 * 1024;
const MAX_TEXT_LENGTH = 400;

function fail(message) {
  throw new Error(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value, maxLength) {
  const text = cleanText(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function anonymizePostText(value, identifiers = []) {
  let text = cleanText(value).replace(/[@＠][A-Za-z0-9_.-]+/g, '');
  for (const identifier of identifiers) {
    const name = cleanText(identifier);
    if (name) text = text.replace(new RegExp(escapeRegExp(name), 'gi'), '');
  }
  return cleanText(text);
}

function stableHash(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 10);
}

const MONTHS = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

export function parseDate(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();

  // IFTTT-style timestamps have no timezone and record Japan wall-clock
  // time. Parse them explicitly so the result does not depend on the
  // timezone of the machine running the daily generation.
  const english = /^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})(?:\s+at)?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i
    .exec(text);
  if (english) {
    const month = MONTHS[english[1].toLowerCase()];
    const day = Number(english[2]);
    const year = Number(english[3]);
    let hour = Number(english[4]);
    const minute = Number(english[5]);
    const second = Number(english[6] ?? 0);
    const meridiem = english[7].toUpperCase();
    if (month === undefined || hour < 1 || hour > 12 || minute > 59 || second > 59) {
      return null;
    }
    if (meridiem === 'PM' && hour !== 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    const date = new Date(Date.UTC(year, month, day, hour - 9, minute, second));
    const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    if (
      jst.getUTCFullYear() !== year ||
      jst.getUTCMonth() !== month ||
      jst.getUTCDate() !== day
    ) {
      return null;
    }
    return date;
  }

  // A timezone-naive ISO date-time is also Japan wall-clock time. Date-only
  // values keep Date.parse's UTC-midnight meaning, which the recent-game
  // year anchoring relies on; explicit offsets/Z are honoured as written.
  const naiveIso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/
    .exec(text);
  if (naiveIso) {
    const [, year, month, day, hour, minute] = naiveIso.map(Number);
    const second = Number(naiveIso[6] ?? 0);
    const date = new Date(Date.UTC(year, month - 1, day, hour - 9, minute, second));
    const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    if (
      jst.getUTCFullYear() !== year ||
      jst.getUTCMonth() !== month - 1 ||
      jst.getUTCDate() !== day ||
      jst.getUTCHours() !== hour ||
      jst.getUTCMinutes() !== minute ||
      jst.getUTCSeconds() !== second
    ) {
      return null;
    }
    return date;
  }

  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time);
}

function formatDate(value) {
  const date = value instanceof Date ? value : parseDate(value);
  if (!date) return '';
  return date.toLocaleDateString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
}

function newestFirst(items, dateOf) {
  return items
    .map((item, index) => ({ item, index, date: parseDate(dateOf(item)) }))
    .filter(entry => entry.date)
    .sort((a, b) => b.date - a.date || a.index - b.index)
    .map(entry => entry.item);
}

function validateItem(item, label = item?.id ?? '(idなし)') {
  if (!isRecord(item)) fail(`${label} はオブジェクトである必要があります`);
  const keys = Object.keys(item).sort();
  const expected = ['id', 'keywords', 'source_title', 'source_url', 'text', 'title'];
  if (JSON.stringify(keys) !== JSON.stringify(expected)) {
    fail(`${label} の項目がスキーマどおりではありません`);
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id)) fail(`${label}.id が不正です`);
  for (const key of ['title', 'text', 'source_title', 'source_url']) {
    if (typeof item[key] !== 'string' || item[key] !== item[key].trim() || !item[key]) {
      fail(`${label}.${key} が不正です`);
    }
  }
  if (item.title.length > 80) fail(`${label}.title が長すぎます`);
  if (item.text.length < 30 || item.text.length > MAX_TEXT_LENGTH) {
    fail(`${label}.text の長さが不正です`);
  }
  if (!Array.isArray(item.keywords) || item.keywords.length < 2 || item.keywords.length > 12) {
    fail(`${label}.keywords が不正です`);
  }
  const seenKeywords = new Set();
  for (const keyword of item.keywords) {
    if (typeof keyword !== 'string' || keyword !== keyword.trim() || !keyword || keyword.length > 40) {
      fail(`${label}.keywords の要素が不正です`);
    }
    const normalized = keyword.toLocaleLowerCase('ja-JP');
    if (seenKeywords.has(normalized)) fail(`${label}.keywords に重複があります`);
    seenKeywords.add(normalized);
  }
  let url;
  try {
    url = new URL(item.source_url);
  } catch {
    fail(`${label}.source_url がURLではありません`);
  }
  if (
    url.protocol !== 'https:' ||
    !['sho5.org','hanshintigers.jp','m.hanshintigers.jp','score.hanshintigers.jp','i.japan-baseball.jp','www.daily.co.jp','www.sanspo.com','www.nikkansports.com'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  ) {
    fail(`${label}.source_url は 許可された出典ドメインのHTTPS URLである必要があります`);
  }
  return item;
}

export function validateKnowledge(knowledge) {
  if (!isRecord(knowledge)) fail('knowledge はオブジェクトである必要があります');
  if (!Number.isInteger(knowledge.version) || knowledge.version < 1) fail('version が不正です');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(knowledge.updated_at ?? '')) fail('updated_at が不正です');
  if (!Array.isArray(knowledge.items) || knowledge.items.length === 0) fail('items が不正です');
  if (knowledge.items.length > MAX_ITEMS) fail(`items は ${MAX_ITEMS} 件以下である必要があります`);
  const ids = new Set();
  for (const item of knowledge.items) {
    validateItem(item);
    if (ids.has(item.id)) fail(`id が重複しています: ${item.id}`);
    ids.add(item.id);
  }
  const bytes = Buffer.byteLength(`${JSON.stringify(knowledge, null, 2)}\n`, 'utf8');
  if (bytes > MAX_BYTES) fail(`knowledge.json が ${MAX_BYTES} bytes を超えています`);
  return knowledge;
}

function requireArray(value, label) {
  if (!Array.isArray(value)) fail(`${label} は配列である必要があります`);
  return value;
}

function recentGameTime(game, lastUpdated) {
  if (!isRecord(game)) fail('直近試合データの形式が不正です');
  const date = cleanText(game.date);
  const opponent = cleanText(game.opponent);
  if (!date || !opponent) fail('直近試合データに日付または対戦相手がありません');
  const full = parseDate(date);
  if (full) return full.getTime();
  // Recent games use M/D without a year; anchor them to lastUpdated's year,
  // rolling back a year for December games seen from a January update.
  const match = /^(\d{1,2})\/(\d{1,2})$/.exec(date);
  if (!match) fail(`直近試合データの日付を解釈できません: ${date}`);
  const anchor = parseDate(lastUpdated);
  let time = Date.UTC(anchor.getUTCFullYear(), Number(match[1]) - 1, Number(match[2]));
  if (time > anchor.getTime()) {
    time = Date.UTC(anchor.getUTCFullYear() - 1, Number(match[1]) - 1, Number(match[2]));
  }
  return time;
}

function sortRecentGames(games, lastUpdated) {
  return games
    .map((game, index) => ({ game, index, time: recentGameTime(game, lastUpdated) }))
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map(entry => entry.game);
}

function resultsItems(results) {
  if (!isRecord(results) || !isRecord(results.farmSummary) || !isRecord(results.farmSummary.raw)) {
    fail('data/results.json の形式が不正です');
  }
  const raw = results.farmSummary.raw;
  const required = ['試合', '打率', '安打', '本塁打', '打点', '四球', '盗塁', '出塁率', '得点圏'];
  for (const key of required) {
    if (typeof raw[key] !== 'string' || !raw[key]) fail(`成績データに ${key} がありません`);
  }
  if (typeof results.lastUpdated !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(results.lastUpdated)) {
    fail('成績データの lastUpdated が不正です');
  }
  const longHits = ['二塁打', '三塁打', '本塁打']
    .reduce((sum, key) => sum + (Number.parseInt(raw[key], 10) || 0), 0);
  const items = [{
    id: 'dynamic-season-results',
    title: 'シーズン成績（ファーム）',
    text: truncate(
      `谷端将伍選手のシーズン成績（ファーム、最終更新日 ${results.lastUpdated}）は、${raw['試合']}試合、打率${raw['打率']}、安打${raw['安打']}、本塁打${raw['本塁打']}、打点${raw['打点']}、長打${longHits}、四球${raw['四球']}、盗塁${raw['盗塁']}、出塁率${raw['出塁率']}、得点圏打率${raw['得点圏']}です。`,
      MAX_TEXT_LENGTH,
    ),
    keywords: ['最新成績', 'シーズン成績', 'ファーム', '打率', '安打', '打点', '出塁率', results.lastUpdated],
    source_title: 'Results - 谷端将伍',
    source_url: 'https://sho5.org/results.html',
  }];

  const recentGames = sortRecentGames(
    requireArray(results.recentGames, 'data/results.json recentGames'),
    results.lastUpdated,
  ).slice(0, 6);
  for (const game of recentGames) {
    const date = cleanText(game.date);
    const opponent = cleanText(game.opponent);
    const kind = cleanText(game.gameKind);
    const battingResults = cleanText(game.battingResults);
    items.push({
      id: `dynamic-recent-game-${stableHash(`${date}|${opponent}|${battingResults}`)}`,
      title: truncate(`直近の試合 ${date} ${opponent}戦`, 80),
      text: truncate(
        `谷端将伍選手の${date}の${opponent}戦${kind ? `（${kind}）` : ''}は、${cleanText(game.atBats)}打数${cleanText(game.hits)}安打、本塁打${cleanText(game.homeRuns)}、打点${cleanText(game.rbi)}でした。打席結果は「${battingResults}」です。`,
        MAX_TEXT_LENGTH,
      ),
      keywords: ['直近の試合', '最近の試合', date, opponent, kind || '試合結果', '打席結果'],
      source_title: 'Results - 谷端将伍',
      source_url: 'https://sho5.org/results.html',
    });
  }
  return items;
}

function podcastItems(episodes) {
  return newestFirst(requireArray(episodes, 'Podcast episodes'), episode => episode?.date)
    .slice(0, 5)
    .map(episode => {
      if (!isRecord(episode)) fail('Podcastエピソードの形式が不正です');
      const episodeId = cleanText(episode.episode_id).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const title = truncate(episode.title, 80);
      const description = truncate(
        String(episode.description ?? '').replace(/LINEでも[\s\S]*$/, ''),
        330,
      );
      if (!episodeId || !title || !description) fail('Podcastエピソードに必須項目がありません');
      return {
        id: `dynamic-podcast-${episodeId}`,
        title,
        text: truncate(`${formatDate(episode.date)}公開のPodcast概要です。${description}`, MAX_TEXT_LENGTH),
        keywords: ['Podcast', 'Radio', 'Sho5 Fan Site Radio', '最近の出来事', formatDate(episode.date)],
        source_title: 'Sho5 Fan Site Radio',
        source_url: 'https://sho5.org/podcast/',
      };
    });
}

const CLICKBAIT_PATTERN = /衝撃|速報|劇的|騒然|激震|悲劇|異変|判明|独占|考察|ネットの反応|完全敗北|とんでもない|まさか|緊急事態|歴史的|スター激突|状況一変|逆転判明|激突|ヤバ|直撃|騒ぎ|交錯|担架|倒れた|東京谷端/;
const TRUSTED_YOUTUBE_PATTERN = /ABCテレビ公式チャンネル|虎バン|阪神タイガース公式|公式チャンネル|【ハイライト】|インタビュー|登場曲|フレッシュオールスター/;
const TRUSTED_X_USERS = new Set([
  'tigersdreamlink', 'hanshintigersjp', 'monthlytigers', 'toraco_tigers',
  'tigers_women', 'tigersgoodsinfo', 'npb', 'npb_bbpromotion',
]);

function normalizedTitle(title) {
  return cleanText(title).toLowerCase().replace(/[#＃][^\s]+/g, '').replace(/[\s\p{P}\p{S}]+/gu, '');
}

function youtubeItems(videos) {
  const sorted = newestFirst(requireArray(videos, 'data/youtube-public.json'), video => video?.publishedAt);
  const seen = new Set();
  const trusted = [];
  const other = [];
  for (const video of sorted) {
    if (!isRecord(video)) fail('YouTubeデータの形式が不正です');
    const title = truncate(video.title, 72);
    if (!title) fail('YouTubeデータにタイトルがありません');
    const key = normalizedTitle(title);
    if (!key || seen.has(key) || !title.includes('谷端') || CLICKBAIT_PATTERN.test(title)) continue;
    seen.add(key);
    const haystack = `${title} ${cleanText(video.channel)} ${cleanText(video.description)}`;
    (TRUSTED_YOUTUBE_PATTERN.test(haystack) ? trusted : other).push(video);
  }
  const selected = [
    ...trusted.slice(0, 8).map(video => ({ video, trusted: true })),
    ...other.slice(0, 4).map(video => ({ video, trusted: false })),
  ];
  return selected.map(({ video, trusted: isTrusted }) => {
    const title = truncate(anonymizePostText(video.title), 72);
    const description = truncate(anonymizePostText(video.description), 200);
    const label = isTrusted ? 'YouTube公式・報道系候補動画' : 'YouTube動画（投稿者の主張）';
    const caution = isTrusted
      ? '公式・報道系候補として選別した動画のタイトル・概要です。チャンネル情報がないため、公式確認済みではありません。'
      : '動画タイトル・概要の内容は投稿者の主張であり、確認済みの事実として断定できません。';
    return {
      id: `dynamic-youtube-${stableHash(video.url || `${title}|${video.publishedAt}`)}`,
      title: truncate(`YouTube動画: ${title}`, 80),
      text: truncate(
        `【出典種別: ${label}】${caution}${formatDate(video.publishedAt)}公開のYouTube動画「${title}」が紹介されています。${description ? `概要では「${description}」と紹介されています。` : ''}`,
        MAX_TEXT_LENGTH,
      ),
      keywords: ['YouTube', '動画', isTrusted ? '公式・報道系候補動画' : '最新動画', formatDate(video.publishedAt), truncate(title, 40)],
      source_title: 'YouTube Updates - Shogo Fan Site',
      source_url: 'https://sho5.org/youtube.html',
    };
  });
}

function fanReactionItems(posts, kind) {
  const isX = kind === 'x';
  const label = isX ? 'X' : 'Bluesky';
  const sorted = newestFirst(posts, post => post?.createdAt);
  const trusted = [];
  const fan = [];
  const seen = new Set();
  for (const post of sorted) {
    if (!isRecord(post)) fail(`${label}データの形式が不正です`);
    if (!truncate(post.text, 300)) fail(`${label}データに本文がありません`);
    const author = cleanText(isX ? post.userName : (post.displayName || post.handle));
    const text = truncate(
      anonymizePostText(post.text, [post.userName, post.displayName, post.handle]),
      300,
    );
    if (!text) continue;
    const key = normalizedTitle(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const isTrusted = isX && TRUSTED_X_USERS.has(author.toLowerCase());
    (isTrusted ? trusted : fan).push(post);
  }
  const selected = isX
    ? [...trusted.slice(0, 5).map(post => ({ post, trusted: true })), ...fan.slice(0, 5).map(post => ({ post, trusted: false }))]
    : fan.slice(0, 10).map(post => ({ post, trusted: false }));
  return selected.map(({ post, trusted: isTrusted }) => {
    const text = truncate(
      anonymizePostText(post.text, [post.userName, post.displayName, post.handle]),
      300,
    );
    const author = cleanText(isX ? post.userName : (post.displayName || post.handle));
    const url = isX ? post.tweetUrl : post.postUrl;
    const sourceLabel = isTrusted ? `${label}公式アカウント投稿` : `${label}投稿（ファン反応）`;
    const caution = isTrusted
      ? `これは${label}の公式アカウントによる投稿です。`
      : `これは${label}に投稿されたファン反応で、投稿者の主張であり、確認済みの事実ではありません。`;
    return {
      id: `dynamic-${kind}-${isTrusted ? 'official' : 'reaction'}-${stableHash(url || `${post.createdAt}|${text}`)}`,
      title: isTrusted ? `${label}公式投稿 ${formatDate(post.createdAt)}` : `${label}のファン反応 ${formatDate(post.createdAt)}`,
      text: truncate(
        `【出典種別: ${sourceLabel}】${caution}${formatDate(post.createdAt)}に${isTrusted && author ? `${author}さんが` : ''}「${text}」と投稿しています。`,
        MAX_TEXT_LENGTH,
      ),
      keywords: [label, isTrusted ? '公式アカウント' : 'ファン反応', '投稿', '最新投稿', formatDate(post.createdAt)],
      source_title: isX ? 'X Updates - Shogo Fan Site' : 'Bluesky Updates - Shogo Fan Site',
      source_url: isX ? 'https://sho5.org/x.html' : 'https://sho5.org/bsky.html',
    };
  });
}

export function buildKnowledge({
  base,
  xArchiveItems = [],
  results,
  xPosts,
  youtubeVideos,
  bluesky,
  episodes = [],
  preservedPodcastItems = null,
  updatedAt,
}) {
  if (!isRecord(base) || !Array.isArray(base.items)) fail('ai/knowledge-base.json の形式が不正です');
  if (!Array.isArray(xArchiveItems)) fail('ai/knowledge-x-archive.json の形式が不正です');
  if (!isRecord(bluesky) || !Array.isArray(bluesky.posts)) {
    fail('data/bluesky-public.json の形式が不正です');
  }
  const items = [
    ...base.items,
    ...xArchiveItems,
    ...resultsItems(results),
    ...(preservedPodcastItems ?? podcastItems(episodes)),
    ...youtubeItems(youtubeVideos),
    ...fanReactionItems(requireArray(xPosts, 'data/x-public.json'), 'x'),
    ...fanReactionItems(bluesky.posts, 'bluesky'),
  ];
  return validateKnowledge({
    version: base.version ?? 1,
    updated_at: updatedAt,
    items,
  });
}

async function readJson(filePath, label) {
  let text;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    const wrapped = new Error(`${label} を読み込めません: ${error.message}`);
    wrapped.code = error.code;
    wrapped.cause = error;
    throw wrapped;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} のJSONが壊れています: ${error.message}`);
  }
}

async function readOptionalXArchive(rootDir) {
  let archive;
  try {
    archive = await readJson(
      path.join(rootDir, 'ai/knowledge-x-archive.json'),
      'ai/knowledge-x-archive.json',
    );
  } catch (error) {
    // The archive is an optional one-off initial build. Only a genuinely
    // absent file is fine for fixtures/older trees; permission errors,
    // directories, broken JSON, and other I/O failures must not silently
    // drop the archive from the daily knowledge.
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  if (!isRecord(archive) || !Array.isArray(archive.items)) {
    fail('ai/knowledge-x-archive.json の形式が不正です');
  }
  return archive.items;
}

async function fetchEpisodes(fetchImpl) {
  try {
    const response = await fetchImpl(EPISODES_URL, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const episodes = await response.json();
    if (!Array.isArray(episodes)) throw new Error('配列ではありません');
    return episodes;
  } catch (error) {
    console.warn(`Podcast episodesを取得できませんでした: ${error.message}`);
    return null;
  }
}

function jstDate(now) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
}

export async function generateKnowledge({
  rootDir = ROOT_DIR,
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const [base, xArchiveItems, results, xPosts, youtubeVideos, bluesky, episodes] = await Promise.all([
    readJson(path.join(rootDir, 'ai/knowledge-base.json'), 'ai/knowledge-base.json'),
    readOptionalXArchive(rootDir),
    readJson(path.join(rootDir, 'data/results.json'), 'data/results.json'),
    readJson(path.join(rootDir, 'data/x-public.json'), 'data/x-public.json'),
    readJson(path.join(rootDir, 'data/youtube-public.json'), 'data/youtube-public.json'),
    readJson(path.join(rootDir, 'data/bluesky-public.json'), 'data/bluesky-public.json'),
    fetchEpisodes(fetchImpl),
  ]);

  const outputPath = path.join(rootDir, 'ai/knowledge.json');
  let existing = null;
  try {
    existing = await readJson(outputPath, 'ai/knowledge.json');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  // If the Podcast feed cannot be fetched, keep the Podcast items from the
  // existing knowledge.json instead of silently deleting them. Without an
  // existing file there is nothing to preserve, so fail without writing.
  let preservedPodcastItems = null;
  if (episodes === null) {
    if (!existing) {
      fail('Podcast episodesを取得できず、保持できる既存の ai/knowledge.json もありません');
    }
    validateKnowledge(existing);
    preservedPodcastItems = existing.items
      .filter(item => item.id.startsWith('dynamic-podcast-'))
      .map(item => ({ ...item, keywords: [...item.keywords] }));
    console.warn(
      `既存のPodcast知識 ${preservedPodcastItems.length} 件を保持します`,
    );
  }

  const generated = buildKnowledge({
    base,
    xArchiveItems,
    results,
    xPosts,
    youtubeVideos,
    bluesky,
    episodes: episodes ?? [],
    preservedPodcastItems,
    updatedAt: jstDate(now),
  });

  if (
    existing &&
    existing.version === generated.version &&
    JSON.stringify(existing.items) === JSON.stringify(generated.items)
  ) {
    return { changed: false, knowledge: existing, outputPath };
  }

  const temporaryPath = `${outputPath}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(generated, null, 2)}\n`, 'utf8');
  await rename(temporaryPath, outputPath);
  return { changed: true, knowledge: generated, outputPath };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  generateKnowledge()
    .then(({ changed, knowledge }) => {
      console.log(
        changed
          ? `Generated ai/knowledge.json (${knowledge.items.length} items)`
          : `ai/knowledge.json is unchanged (${knowledge.items.length} items)`,
      );
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
}
