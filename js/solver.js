/**
 * 荷塘青蛙棋 — 規則與 AI 解題器（純函式，不依賴 DOM / Three.js）
 *
 * board 編碼：0 = 空荷葉，1 = 綠蛙（往右 / 跳棋模式的青蛙），2 = 橘蛙（往左）
 */

export const MODES = {
  classic3: {
    kind: 'linear',
    label: '經典 3對3',
    longLabel: '經典青蛙過河 3對3',
    start: [1, 1, 1, 0, 2, 2, 2],
    minSteps: 15
  },
  advanced4: {
    kind: 'linear',
    label: '進階 4對4',
    longLabel: '進階青蛙過河 4對4',
    start: [1, 1, 1, 1, 0, 2, 2, 2, 2],
    minSteps: 24
  },
  peg5x5: {
    kind: 'peg',
    label: '跳棋 5×5',
    longLabel: '荷塘青蛙跳棋 5×5',
    size: 5,
    // 中央留空，其餘 24 格都是青蛙
    start: Array.from({ length: 25 }, (_, i) => (i === 12 ? 0 : 1))
  }
};

/* ------------------------------------------------------------------ */
/* 青蛙過河（一維）                                                    */
/* ------------------------------------------------------------------ */

export function linearGoalKey(len) {
  const n = (len - 1) / 2;
  return '2'.repeat(n) + '0' + '1'.repeat(n);
}

/** 綠蛙只能往右、橘蛙只能往左：前進一格或跳過一隻青蛙 */
export function linearTargets(board, i) {
  const val = board[i];
  if (val === 0) return [];
  const dir = val === 1 ? 1 : -1;
  const n1 = i + dir;
  const n2 = i + dir * 2;
  if (n1 < 0 || n1 >= board.length) return [];
  if (board[n1] === 0) return [{ to: n1, jumped: -1 }];
  if (n2 >= 0 && n2 < board.length && board[n2] === 0) return [{ to: n2, jumped: -1 }];
  return [];
}

/**
 * BFS 求最短解，回傳下一步與剩餘步數；死局回傳 null。
 * 狀態數極少（4對4 也只有數百種），可同步計算。
 */
export function linearHint(board) {
  const goal = linearGoalKey(board.length);
  const startKey = board.join('');
  if (startKey === goal) return null;

  const queue = [{ arr: board.slice(), first: null, depth: 0 }];
  const visited = new Set([startKey]);
  for (let head = 0; head < queue.length; head++) {
    const { arr, first, depth } = queue[head];
    for (let i = 0; i < arr.length; i++) {
      const [t] = linearTargets(arr, i);
      if (!t) continue;
      const next = arr.slice();
      next[t.to] = arr[i];
      next[i] = 0;
      const key = next.join('');
      if (visited.has(key)) continue;
      const move = first || { from: i, to: t.to, jumped: -1 };
      if (key === goal) return { ...move, remaining: depth + 1 };
      visited.add(key);
      queue.push({ arr: next, first: move, depth: depth + 1 });
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 荷塘跳棋（Peg Solitaire，8 方向）                                  */
/* ------------------------------------------------------------------ */

const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];
const moveCache = new Map();

/** 預先算好所有 [from, over, to] 三元組 */
function pegMoveList(size) {
  if (moveCache.has(size)) return moveCache.get(size);
  const list = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      for (const [dr, dc] of DIRS) {
        const tr = r + dr * 2;
        const tc = c + dc * 2;
        if (tr < 0 || tr >= size || tc < 0 || tc >= size) continue;
        list.push([r * size + c, (r + dr) * size + (c + dc), tr * size + tc]);
      }
    }
  }
  moveCache.set(size, list);
  return list;
}

export function pegTargets(board, i, size = 5) {
  if (board[i] !== 1) return [];
  return pegMoveList(size)
    .filter(([f, o, t]) => f === i && board[o] === 1 && board[t] === 0)
    .map(([, o, t]) => ({ to: t, jumped: o }));
}

function toMask(board) {
  let m = 0;
  for (let i = 0; i < board.length; i++) if (board[i] === 1) m |= 1 << i;
  return m >>> 0;
}

function popcount(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

// 已證明「無法剩 1 隻」的盤面，跨次提示共用以加速
const deadStates = new Set();

/**
 * 深度優先搜尋找出能留到只剩 1 隻的下一步。
 * budget 限制搜尋節點數，避免在手機上卡住畫面。
 * 回傳 { from, to, jumped, solved }：solved=false 表示沒找到保證解，只給啟發式建議。
 */
export function pegHint(board, size = 5, budget = 400000) {
  const moves = pegMoveList(size);
  const start = toMask(board);
  let nodes = 0;
  let aborted = false;

  const legal = (mask) => moves.filter(([f, o, t]) =>
    (mask >>> f) & 1 && (mask >>> o) & 1 && !((mask >>> t) & 1));

  function solve(mask) {
    if (popcount(mask) === 1) return true;
    if (deadStates.has(mask)) return false;
    if (++nodes > budget) { aborted = true; return false; }
    for (const [f, o, t] of legal(mask)) {
      const next = (mask & ~(1 << f) & ~(1 << o)) | (1 << t);
      if (solve(next >>> 0)) return true;
      if (aborted) return false;
    }
    deadStates.add(mask);
    return false;
  }

  const first = legal(start);
  if (first.length === 0) return null;

  for (const [f, o, t] of first) {
    const next = ((start & ~(1 << f) & ~(1 << o)) | (1 << t)) >>> 0;
    if (solve(next)) return { from: f, to: t, jumped: o, solved: true };
    if (aborted) break;
  }

  // 啟發式備案：選擇讓下一手可走步數最多的走法
  let best = null;
  let bestScore = -1;
  for (const [f, o, t] of first) {
    const next = ((start & ~(1 << f) & ~(1 << o)) | (1 << t)) >>> 0;
    const score = legal(next).length;
    if (score > bestScore) { bestScore = score; best = { from: f, to: t, jumped: o }; }
  }
  return { ...best, solved: false, exhausted: !aborted };
}

/* ------------------------------------------------------------------ */
/* 共用                                                                */
/* ------------------------------------------------------------------ */

export function targetsFor(mode, board, i) {
  return MODES[mode].kind === 'peg' ? pegTargets(board, i, MODES[mode].size) : linearTargets(board, i);
}

export function isWin(mode, board) {
  if (MODES[mode].kind === 'peg') return board.filter((v) => v === 1).length === 1;
  return board.join('') === linearGoalKey(board.length);
}

export function hasAnyMove(mode, board) {
  for (let i = 0; i < board.length; i++) if (targetsFor(mode, board, i).length) return true;
  return false;
}
