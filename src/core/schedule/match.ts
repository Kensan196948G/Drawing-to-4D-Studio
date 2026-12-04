import type { ScheduleRow } from '../types.js';
import { normalizeForMatch } from '../worktype/defaults.js';

/** 工種名から「（…）」を除いた基本名。例: 基礎捨石工（投入・均し）→ 基礎捨石工 */
export function baseWorkName(name: string): string {
  const index = name.indexOf('（');
  const halfIndex = name.indexOf('(');
  const cut = index >= 0 ? index : halfIndex;
  return (cut >= 0 ? name.slice(0, cut) : name).trim();
}

/**
 * 工程表の行と工種を対応付ける。
 * 1) 工種コードの一致、2) 工種名の包含（（…）を除いた基本名）の順。
 */
export function matchScheduleRow(
  workTypeCode: string,
  workTypeName: string,
  rows: readonly ScheduleRow[],
): ScheduleRow | undefined {
  // 同じ工種コードの行が複数ある（工程の分割）ときは、最初の開始〜最後の終了を1期間とする（K-04）
  const byCode = rows.filter((row) => row.code !== '' && row.code === workTypeCode);
  const first = byCode[0];
  if (first) {
    if (byCode.length === 1) return first;
    return {
      ...first,
      start: Math.min(...byCode.map((row) => row.start)),
      end: Math.max(...byCode.map((row) => row.end)),
    };
  }

  const base = normalizeForMatch(baseWorkName(workTypeName));
  const full = normalizeForMatch(workTypeName);
  if (!base) return undefined;

  return rows.find((row) => {
    const rowName = normalizeForMatch(row.name);
    if (!rowName) return false;
    if (rowName === full || rowName.includes(base)) return true;
    // 行名が「（追加）調査」のように括弧で始まると基本名が空になり、何にでも一致してしまう
    const rowBase = baseWorkName(rowName);
    return rowBase !== '' && base.includes(rowBase);
  });
}

export function isMatched(workTypeCode: string, workTypeName: string, rows: readonly ScheduleRow[]): boolean {
  return matchScheduleRow(workTypeCode, workTypeName, rows) !== undefined;
}
