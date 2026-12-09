import { readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath} from 'node:url';

import { parseDate} from './generate-ai-knowledge.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OFFICIAL_X_USERS = new Set([
'tigersdreamlink', 'hanshintigersjp', 'monthlytigers', 'toraco_tigers',
'tigers_women', 'tigersgoodsinfo', 'npb', 'npb_bbpromotion',
]);
const SOURCE_URL = 'https://sho5.org/x.html';
const SOURCE_TITLE = 'X Updates - Shogo Fan Site（投稿者保護のため個別投稿リンクなし）';
const INITIAL_SNAPSHOT = {
  posts: 3363,
  period: { from: '2026-08-27', to: '2026-10-21' },
};
const CLASSIFICATION_LABELS = {
  overview: 'Xアーカイブ概要',
  'official-fact-candidate': 'X公式アカウント投稿',
  'report-and-fan-reaction': 'X記録投稿・ファン反応',
  'statement-report': 'X記事紹介',
  'media-report': 'X報道投稿',
  'official-and-fan-reaction': 'X公式投稿・ファン反応',
  'fan-reaction-theme': 'Xファン反応',
  'media-and-onsite-fan-reaction': 'Xファン反応',
};

// One-off initial archive built from every post currently in x-data.txt.
// The summaries below are deliberately curated: the script verifies the
// source population and every representative evidence post, but it does not
// pretend that keyword matching alone can turn fan posts into facts.
// Official posts are treated as fact candidates, media/report accounts as
// reports, and all other posts as fan reaction or opinion.
const CURATED_ITEMS = [
{
id: 'x-archive-overview',
title: 'X投稿アーカイブの概要',
text: '2026年8月27日から10月21日までのX投稿3,363件を、公式投稿、報道・記録投稿、発言・記事紹介、写真・動画・現地体験、ファン反応へ分けて圧縮した初期知識です。公式投稿以外は確認済みの事実として断定しません。',
keywords: ['Xアーカイブ', 'X投稿', '2026年8月', '2026年9月', '2026年10月', 'ファン反応'],
classification: 'overview',
evidence: ['2094706410747752933', '2093312030786875586', '2100569441130209307', '2109545686496948479'],
},
{
id: 'x-archive-official-lineups-2026-09',
title: '2026年9月の公式ファーム起用',
text: '2026年9月1日から27日の阪神公式投稿では、谷端将伍選手はファームで主に二塁手として先発し、9月17日には三塁手、打順は2番、3番、5番、7番、8番などでした。重複したスタメン投稿は1件に圧縮しています。',
keywords: ['公式投稿', 'ファーム', 'スタメン', '打順', '何番', '守備位置', '二塁手', '三塁手', '2026年9月'],
classification: 'official-fact-candidate',
evidence: ['2094706410747752933', '2095048894476673100', '2100501982004015128', '2101894519340061075', '2102257867164381460', '2103401411488919658', '2104055615710769208'],
},
{
id: 'x-archive-official-timely-hits-2026-09',
title: '2026年9月の公式速報に残る適時打',
text: '阪神公式のファーム速報では、谷端将伍選手が2026年9月5日に先制適時二塁打、21日に適時打、23日に9回同点適時打、25日に同点適時打を記録したと伝えられました。9月5日は訂正前投稿を除外し、訂正後の投稿を採用しています。',
keywords: ['公式投稿', '適時打', 'タイムリー', '二塁打', 'ツーベース', '9月5日', 'ロッテ戦', '打撃結果', 'ファーム', '2026年9月', '同点打'],
classification: 'official-fact-candidate',
evidence: ['2096169664057598334', '2101907269340598360', '2102680610548625681', '2103418928047538605'],
},
{
id: 'x-archive-official-talk-goods-2026',
title: '公式の選手トークとバースデーグッズ案内',
text: '2026年9月21日の公式投稿では、テーマ「祖父母」のプレイヤーズトークに谷端将伍選手が登場すると案内されました。10月2日には3月17日生まれの選手を対象とするバースデーグッズ受注が案内され、重複投稿は1件に圧縮しています。',
keywords: ['公式投稿', 'プレイヤーズトーク', '祖父母', 'バースデーグッズ', '3月17日'],
classification: 'official-fact-candidate',
evidence: ['2101884125464477891', '2105824510356472235'],
},
{
id: 'x-archive-late-august-2026-form',
title: '2026年8月下旬の好調とファン反応',
text: '2026年8月28日と29日の記録投稿では、谷端将伍選手がオリックス戦で2試合続けて3安打を記録したと伝えられ、ファン投稿でも猛打賞や打撃の上向きが話題になりました。数値は投稿者の記録であり、公式成績として断定しません。',
keywords: ['2026年8月', '猛打賞', '3安打', 'オリックス戦', 'ファン反応', '好調'],
classification: 'report-and-fan-reaction',
evidence: ['2093312030786875586', '2093656633876574434', '2093674841677410315', '2094054852901114327'],
},
{
id: 'x-archive-early-september-2026-adjustment',
title: '2026年9月上旬の立て直しをめぐる投稿',
text: '2026年9月上旬の投稿では、8月の打撃が7月より立て直し、二塁打などの長打も増えたという集計や見方が共有されました。9月2日には守備を評価するファン投稿もありましたが、いずれも投稿者の集計・感想です。',
keywords: ['2026年9月', '立て直し', '長打', '守備', 'ファン反応', '打撃'],
classification: 'report-and-fan-reaction',
evidence: ['2094797991555342498', '2094896367873503310', '2095092970353803396', '2095093122430841128'],
},
{
id: 'x-archive-statement-draft-day',
title: 'ドラフト当日の発言を紹介した投稿',
text: '2026年9月6日の週刊ベースボールONLINE公式アカウント投稿は、谷端将伍選手の「ドラフト当日も『出ます』と試合に出て、3打数3安打でした」という発言を紹介しました。記事本文の裏付けまではこのX投稿だけでは確認できません。',
keywords: ['発言', 'ドラフト当日', '3打数3安打', '週刊ベースボール', '2026年9月'],
classification: 'statement-report',
evidence: ['2096509693472751819', '2096534309951688991'],
},
{
id: 'x-archive-umpire-collision-2026-09-17',
title: '2026年9月17日の審判との交錯とその後',
text: '2026年9月17日のデイリースポーツ公式アカウント投稿では、ファーム広島戦で谷端将伍選手が三塁審と交錯して担架で運ばれ交代したと伝えられ、その後の投稿では平田2軍監督が異常がなく本人は歩いて帰寮したと説明したと紹介されました。',
keywords: ['2026年9月17日', '三塁審', '交錯', '担架', '負傷交代', 'デイリースポーツ'],
classification: 'media-report',
evidence: ['2100569441130209307', '2100581634508791998'],
},
{
id: 'x-archive-late-september-2026-hero',
title: '2026年9月下旬の同点打とヒーロー反応',
text: '2026年9月23日の公式速報では代打・谷端将伍選手の9回同点適時打が伝えられ、25日にも同点適時打が記録されました。25日夜から26日未明にはヒーローインタビューを祝うファン投稿がありました。',
keywords: ['2026年9月', '同点打', '代打', 'ヒーローインタビュー', 'ファン反応'],
classification: 'official-and-fan-reaction',
evidence: ['2102680610548625681', '2103418928047538605', '2103485003556675997', '2103503244505055451'],
},
{
id: 'x-archive-phoenix-league-2026-10',
title: '2026年10月フェニックス・リーグの投稿',
text: '2026年10月のフェニックス・リーグでは、谷端将伍選手の適時打、犠飛、マルチ安打を伝える記録投稿と、打撃の継続を評価するファン反応がありました。一方で単打中心で長打が少ないという指摘もあり、数値や評価は投稿者のものです。',
keywords: ['フェニックス・リーグ', '2026年10月', '適時打', 'マルチ安打', '長打', 'ファン反応'],
classification: 'report-and-fan-reaction',
evidence: ['2109545686496948479', '2109892049273344414', '2110230111039750159', '2110256747348967464'],
},
{
id: 'x-archive-shortstop-trial-2026-10',
title: '2026年10月の遊撃起用をめぐる投稿',
text: '2026年10月8日から18日のフェニックス・リーグ記録投稿では、谷端将伍選手が遊撃手として先発する試合がありました。15日には失策を伝える投稿もあり、遊撃起用の適否や二塁・三塁との比較がファンの間で議論されました。',
keywords: ['遊撃手', 'ショート', 'フェニックス・リーグ', '2026年10月', '守備', '失策'],
classification: 'report-and-fan-reaction',
evidence: ['2108036861281354042', '2108039499028857330', '2110579955155550430', '2110643631715655811', '2111660517295313021'],
},
{
id: 'x-archive-themes-expectations-concerns',
title: 'X投稿に繰り返し現れた期待と課題',
text: '2026年8月から10月のファン投稿では、立石正広選手や岡城快生選手ら同期と並ぶ将来への期待、後半の打撃改善を評価する声がありました。同時に、一軍定着には長打力、守備位置、体づくり、継続した結果が必要だという課題も繰り返し語られました。',
keywords: ['ファン反応', '期待', '課題', '長打力', '守備位置', '同期', '一軍定着'],
classification: 'fan-reaction-theme',
evidence: ['2094433004835742050', '2104256343725236372', '2104494984963711440', '2104550183145275519', '2110332739140649424'],
},
{
id: 'x-archive-media-onsite-experience',
title: '写真・現地体験に関するX投稿',
text: '2026年9月の投稿には、笑顔の写真への反応、SGLで谷端将伍選手からサインをもらったという現地体験、ヒーロー姿を紹介する投稿がありました。写真や動画の内容そのものはテキストデータだけでは確認できないため、投稿者の説明として扱います。',
keywords: ['写真', 'サイン', '現地', 'SGL', 'ファン反応', '2026年9月'],
classification: 'media-and-onsite-fan-reaction',
evidence: ['2099883355873693846', '2101966856810905945', '2103503244505055451'],
},
];

function fail(message) {
throw new Error(message);
}

function isRecord(value) {
return value!== null && typeof value === 'object' &&!Array.isArray(value);
}

function postId(post) {
return String(post?.tweetUrl?? '').split('/').filter(Boolean).at(-1)?? '';
}

function isoDate(post) {
const date = parseDate(post.createdAt);
if (!date) fail(`投稿日時を解釈できません: ${post.tweetUrl}`);
return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo'});
}

function countBy(values) {
const counts = {};
for (const value of values) counts[value] = (counts[value]?? 0) + 1;
return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

export function classifyXPosts(posts, judgments, publicPosts) {
if (!Array.isArray(posts) ||!Array.isArray(publicPosts) ||!isRecord(judgments?.items)) {
fail('Xアーカイブ入力の形式が不正です');
}
const publicIds = new Set(publicPosts.map(postId));
const ids = posts.map(postId);
if (ids.some(id =>!id) || new Set(ids).size!== ids.length) {
fail('X投稿IDが欠落または重複しています');
}
const dates = posts.map(isoDate).sort();
const reasons = [];
let judged = 0;
let publish = 0;
for (const post of posts) {
const judgment = judgments.items[postId(post)];
if (!judgment) continue;
judged += 1;
if (judgment.verdict === 'publish') publish += 1;
reasons.push((judgment.reasons?? []).join('+') || '(理由なし)');
}
const explicit = patterns => posts.filter(post =>
patterns.some(pattern => post.text.includes(pattern))).length;
return {
posts: posts.length,
period: { from: dates[0], to: dates.at(-1)},
official_posts: posts.filter(post =>
OFFICIAL_X_USERS.has(String(post.userName).toLowerCase())).length,
fan_posts: posts.filter(post =>
!OFFICIAL_X_USERS.has(String(post.userName).toLowerCase())).length,
public_selected_posts: posts.filter(post => publicIds.has(postId(post))).length,
judged_posts: judged,
publish_judgments: publish,
reject_judgments: judged - publish,
unjudged_posts: posts.length - judged,
judgment_reasons: countBy(reasons),
explicit_media_or_onsite_posts: explicit(['写真', '動画', 'サイン', '撮影', '📷', '📸']),
explicit_statement_or_interview_posts: explicit([
'インタビュー', '語っ', 'コメント', 'プレイヤーズトーク', 'PLAYERSVOICE', '一問一答',
]),
posts_with_links: explicit(['https://t.co/']),
};
}

export function assertInitialXArchiveSnapshot(summary) {
if (
summary.posts!== INITIAL_SNAPSHOT.posts ||
summary.period.from!== INITIAL_SNAPSHOT.period.from ||
summary.period.to!== INITIAL_SNAPSHOT.period.to
) {
fail(
`X初期アーカイブの対象が初期スナップショットと異なります（${summary.posts}件、${summary.period.from}〜${summary.period.to}）。` +
'手作業キュレーションを更新してから再生成してください',
);
}
}

export function buildXArchiveKnowledge(posts, judgments, publicPosts) {
const summary = classifyXPosts(posts, judgments, publicPosts);
const byId = new Map(posts.map(post => [postId(post), post]));
const sourcePosts = new Map();

const items = CURATED_ITEMS.map(({ classification, evidence,...item}) => {
for (const id of evidence) {
const post = byId.get(id);
if (!post) fail(`代表投稿がx-data.txtにありません: ${id}`);
const existing = sourcePosts.get(id);
if (existing) {
existing.used_for.push(item.id);
} else {
sourcePosts.set(id, {
date: isoDate(post),
account: post.userName,
url: post.tweetUrl,
classification: OFFICIAL_X_USERS.has(String(post.userName).toLowerCase())
? 'official'
: classification,
used_for: [item.id],
});
}
}
const label = CLASSIFICATION_LABELS[classification];
if (!label) fail(`未知のXアーカイブ分類です: ${classification}`);
return {
...item,
text: `【出典種別: ${label}】${item.text}`,
source_title: SOURCE_TITLE,
source_url: SOURCE_URL,
};
});

assertInitialXArchiveSnapshot(summary);

return {
version: 1,
// Date this one-off initial snapshot was curated. The guard above keeps
// it from being regenerated against a different post population.
generated_at: '2026-12-09',
source: {
file: 'x-data.txt',
...summary,
compression_policy: [
'公式投稿は事実候補、報道・記録投稿は出典種別を明記、ファン投稿は反応・意見として区別する',
'同一スタメンや同一グッズ案内などの重複は1件に圧縮し、訂正前投稿を除外して訂正後の投稿を採用する',
'単なる感想、侮辱、無関係投稿は個別知識にせず、期待と課題のテーマとして必要な範囲だけ要約する',
'写真・動画はテキストで確認できる説明だけを使い、媒体内容を推測しない',
],
},
items,
source_posts: [...sourcePosts.values()].sort((a, b) =>
a.date.localeCompare(b.date) || a.url.localeCompare(b.url)),
};
}

async function readJson(filePath) {
return JSON.parse(await readFile(filePath, 'utf8'));
}

export async function generateXArchiveKnowledge({ rootDir = ROOT_DIR} = {}) {
const [posts, judgments, publicPosts] = await Promise.all([
readJson(path.join(rootDir, 'x-data.txt')),
readJson(path.join(rootDir, 'data/x-judgments.json')),
readJson(path.join(rootDir, 'data/x-public.json')),
]);
const archive = buildXArchiveKnowledge(posts, judgments, publicPosts);
const outputPath = path.join(rootDir, 'ai/knowledge-x-archive.json');
await writeFile(outputPath, `${JSON.stringify(archive, null, 2)}\n`, 'utf8');
return { archive, outputPath};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
generateXArchiveKnowledge()
.then(({ archive}) => {
console.log(
`Generated ai/knowledge-x-archive.json (${archive.items.length} items from ${archive.source.posts} posts)`,
);
})
.catch(error => {
console.error(error);
process.exitCode = 1;
});
}
