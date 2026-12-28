import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractFarmSummary,
  extractRecentGames,
  fetchSourceHtml,
  reuseTimestampsIfUnchanged,
} from '../scripts/update-results-data.js';

const FARM_TABLE = `
<section><h3>ファームの成績</h3>
<table class="bb-playerStatsTable--summary">
<tr><th>打率</th><th>試合</th><th>打席</th><th>打数</th><th>安打</th><th>二塁打</th><th>三塁打</th><th>本塁打</th><th>打点</th></tr>
<tr><td>.250</td><td>10</td><td>40</td><td>36</td><td>9</td><td>2</td><td>0</td><td>1</td><td>5</td></tr>
<tr><th>四球</th><th>盗塁</th><th>出塁率</th><th>得点圏</th></tr>
<tr><td>4</td><td>1</td><td>.325</td><td>.300</td></tr>
</table></section>`;

const GAME_TABLE = `
<table id="game_b">
<tr><th>日付</th></tr>
<tr><td>10/28</td><td>相手</td><td>2</td><td>1</td><td>0</td><td>0</td><td>0</td><td>0</td><td>2</td><td>0</td><td>四球、右安</td></tr>
</table>`;

function page(farm = FARM_TABLE, games = GAME_TABLE) {
  return `<html><body>${farm}${games}</body></html>`;
}

test('正常な表からは成績を取り出せる', () => {
  const farm = extractFarmSummary(page());
  assert.equal(farm.display[0].value, '.250');
  assert.equal(farm.display[3].value, '3'); // 長打 = 2 + 0 + 1
  const games = extractRecentGames(page());
  assert.equal(games.length, 1);
  assert.equal(games[0].hits, '1');
});

test('必須列が欠けた表はエラーになり、前回データを上書きしない', () => {
  const broken = FARM_TABLE.replace('<th>打率</th>', '<th>順位</th>');
  assert.throws(() => extractFarmSummary(page(broken)), /必須列「打率」/);
});

test('見出しと値の列数が違う表はエラーになる', () => {
  const broken = FARM_TABLE.replace('<td>5</td>', '');
  assert.throws(() => extractFarmSummary(page(broken)), /列数が一致しません/);
});

test('率が数値でない場合はエラーになる', () => {
  const broken = FARM_TABLE.replace('<td>.250</td>', '<td>abc</td>');
  assert.throws(() => extractFarmSummary(page(broken)), /率の形式ではありません/);
});

test('1試合・打数0で率が記録なし表示でも取り出せる', () => {
  const early = FARM_TABLE
    .replace('<td>.250</td><td>10</td><td>40</td><td>36</td><td>9</td>', '<td>-</td><td>1</td><td>1</td><td>0</td><td>0</td>')
    .replace('<td>.325</td><td>.300</td>', '<td>--</td><td>-</td>');
  const farm = extractFarmSummary(page(early));
  assert.equal(farm.display[0].value, '-');
  assert.equal(farm.display[7].value, '-');
});

test('得点圏だけ記録なし表示でも取り出せる', () => {
  const noRisp = FARM_TABLE.replace('<td>.300</td>', '<td>--</td>');
  assert.equal(extractFarmSummary(page(noRisp)).display[7].value, '--');
});

test('「試合記録なし」行は試合データとして数えない', () => {
  const empty = `<table id="game_b"><tr><th>日付</th></tr><tr><td colspan="11">試合記録なし</td></tr></table>`;
  assert.deepEqual(extractRecentGames(page(FARM_TABLE, empty)), []);
});

test('列不足の試合行はエラーになる', () => {
  const broken = `<table id="game_b"><tr><th>日付</th></tr><tr><td>10/28</td><td>相手</td></tr></table>`;
  assert.throws(() => extractRecentGames(page(FARM_TABLE, broken)), /列数が不足/);
});

test('内容が同じなら fetchedAt と lastUpdated を前回のままにする', () => {
  const previous = {
    fetchedAt: '2026-11-20T00:00:00.000Z',
    lastUpdated: '2026-11-20',
    farmSummary: { display: [] },
    recentGames: [],
  };
  const next = {
    fetchedAt: '2026-11-21T00:00:00.000Z',
    lastUpdated: '2026-11-21',
    farmSummary: { display: [] },
    recentGames: [],
  };
  const merged = reuseTimestampsIfUnchanged(previous, next);
  assert.equal(merged.fetchedAt, previous.fetchedAt);
  assert.equal(merged.lastUpdated, previous.lastUpdated);

  const changed = reuseTimestampsIfUnchanged(previous, {
    ...next,
    farmSummary: { display: [{ label: '打率', value: '.300' }] },
  });
  assert.equal(changed.fetchedAt, next.fetchedAt);
});


test('本文読み込みが滞留したらタイムアウトで打ち切る', async () => {
  const stalledFetch = async (url, options) => ({
    ok: true,
    status: 200,
    text: () => new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    }),
  });
  // AbortSignal.timeout のタイマーはイベントループを維持しないため、
  // Node 22 の CI では Promise 未解決のままプロセスが終了し得る。
  // タイムアウト発火までイベントループを生かす keepAlive を置く。
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(fetchSourceHtml(stalledFetch, 10), error => {
      assert.equal(error.name, 'TimeoutError');
      return true;
    });
  } finally {
    clearTimeout(keepAlive);
  }
});
