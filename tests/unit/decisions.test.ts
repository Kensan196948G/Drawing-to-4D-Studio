/**
 * 2026-12-04 に利用者が番号選択で決めた仕様（K-01〜K-07、docs/project/04-approval.md）の検証。
 */
import { describe, expect, it } from 'vitest';
import { decodeDxfText, parseDxf } from '../../src/core/dxf/parser';
import { matchScheduleRow } from '../../src/core/schedule/match';
import { estimateAssignments, mergeCaseDictionary } from '../../src/core/worktype/estimate';
import {
  applyElevationNotes,
  defaultElevations,
  validateElevations,
  type ElevationNote,
} from '../../src/core/worktype/elevation';
import type {
  ArcEntity,
  CircleEntity,
  DictionaryTerm,
  DxfDrawing,
  PolylineEntity,
  ScheduleRow,
} from '../../src/core/types';

function dxf(entities: string[], blocks: string[] = []): DxfDrawing {
  // prettier-ignore
  const lines = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
    ...(blocks.length ? ['0', 'SECTION', '2', 'BLOCKS', ...blocks, '0', 'ENDSEC'] : []),
    '0', 'SECTION', '2', 'ENTITIES', ...entities, '0', 'ENDSEC', '0', 'EOF',
  ];
  return parseDxf(lines.join('\n'), 'test.dxf');
}

const ofType = <T extends DxfDrawing['entities'][number]>(drawing: DxfDrawing, type: T['type']): T[] =>
  drawing.entities.filter((entity): entity is T => entity.type === type);

describe('K-01 elevation notes do not swap top and bottom', () => {
  it('keeps the noted top and reports the inconsistency', () => {
    const note: ElevationNote = {
      id: 'note-0',
      source: 'マウンド天端 -14.0',
      label: 'マウンド天端',
      value: -14,
      kind: 'top',
      workTypeCode: '030',
      confidence: 0.85,
    };
    const { elevations } = applyElevationNotes(defaultElevations(), [note]);
    const mound = elevations.find((entry) => entry.workTypeCode === '030');
    expect(mound?.top).toBe(-14);
    expect(mound?.bottom).toBe(-13.5);
    expect(validateElevations(elevations).some((error) => error.includes('天端は底面より高い'))).toBe(true);
  });
});

describe('K-02 mirrored DXF geometry', () => {
  it('maps a CIRCLE with extrusion (0,0,-1) to world coordinates', () => {
    // prettier-ignore
    const drawing = dxf(['0', 'CIRCLE', '8', 'L', '10', '10', '20', '5', '40', '2', '210', '0', '220', '0', '230', '-1']);
    const circle = ofType<CircleEntity>(drawing, 'circle')[0];
    expect(circle?.center).toEqual({ x: -10, y: 5 });
  });

  it('maps an ARC with extrusion (0,0,-1) and keeps it counter-clockwise', () => {
    // prettier-ignore
    const drawing = dxf(['0', 'ARC', '8', 'L', '10', '0', '20', '0', '40', '1', '50', '0', '51', '90', '230', '-1']);
    const arc = ofType<ArcEntity>(drawing, 'arc')[0];
    expect(arc?.startAngle).toBeCloseTo(90, 6);
    expect(arc?.endAngle).toBeCloseTo(180, 6);
  });

  it('maps an LWPOLYLINE with extrusion (0,0,-1) and flips the bulge', () => {
    // prettier-ignore
    const drawing = dxf([
      '0', 'LWPOLYLINE', '8', 'L', '90', '2', '70', '0', '210', '0', '220', '0', '230', '-1',
      '10', '0', '20', '0', '42', '1', '10', '10', '20', '0',
    ]);
    const polyline = ofType<PolylineEntity>(drawing, 'polyline')[0];
    expect(polyline?.points.map((point) => point.x)).toEqual([0, -10]);
    expect(polyline?.bulges[0]).toBe(-1);
  });

  // prettier-ignore
  const block = [
    '0', 'BLOCK', '8', '0', '2', 'B', '70', '0', '10', '0', '20', '0',
    '0', 'LWPOLYLINE', '8', 'BL', '90', '2', '70', '0', '10', '0', '20', '0', '42', '1', '10', '5', '20', '0',
    '0', 'ENDBLK', '8', '0',
  ];

  it('flips the bulge for an INSERT with a negative X scale', () => {
    const drawing = dxf(
      ['0', 'INSERT', '8', 'L', '2', 'B', '10', '100', '20', '0', '41', '-1', '42', '1'],
      block,
    );
    const polyline = ofType<PolylineEntity>(drawing, 'polyline')[0];
    expect(polyline?.points.map((point) => point.x)).toEqual([100, 95]);
    expect(polyline?.bulges[0]).toBe(-1);
  });

  it('mirrors an INSERT whose extrusion is (0,0,-1)', () => {
    const drawing = dxf(['0', 'INSERT', '8', 'L', '2', 'B', '10', '100', '20', '0', '230', '-1'], block);
    const polyline = ofType<PolylineEntity>(drawing, 'polyline')[0];
    expect(polyline?.points.map((point) => point.x)).toEqual([-100, -105]);
    expect(polyline?.bulges[0]).toBe(-1);
  });
});

describe('K-03 learned exact terms match layer names only', () => {
  it('does not suggest a work type from a note that merely contains a learned layer name', () => {
    // prettier-ignore
    const drawing = dxf([
      '0', 'LWPOLYLINE', '8', 'ZONE', '90', '4', '70', '1',
      '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10',
      '0', 'TEXT', '8', 'ZONE', '10', '5', '20', '5', '40', '1', '1', '区画1',
    ]);
    const learned: DictionaryTerm = {
      id: 'learned-040-1',
      pattern: '1',
      matchType: 'exact',
      workTypeCode: '040',
      confidence: 1,
      priority: 200,
      source: 'learned',
    };
    const zone = estimateAssignments(drawing, [learned]).find((item) => item.layer === 'ZONE');
    expect(zone?.candidates.some((candidate) => candidate.workTypeCode === '040')).toBe(false);
  });
});

describe('K-03 seed exact terms still match notes', () => {
  it('keeps the built-in 「函」 term matching a note such as 「1号函」', () => {
    // prettier-ignore
    const drawing = dxf([
      '0', 'LWPOLYLINE', '8', 'ZONE', '90', '4', '70', '1',
      '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10',
      '0', 'TEXT', '8', 'ZONE', '10', '5', '20', '5', '40', '1', '1', '1号函',
    ]);
    const seed: DictionaryTerm = {
      id: 'seed-040-函',
      pattern: '函',
      matchType: 'exact',
      workTypeCode: '040',
      confidence: 0.6,
      priority: 20,
      source: 'seed',
    };
    const zone = estimateAssignments(drawing, [seed]).find((item) => item.layer === 'ZONE');
    expect(zone?.candidates.some((candidate) => candidate.workTypeCode === '040')).toBe(true);
  });
});

describe('K-02 full-circle arcs keep their sweep', () => {
  // prettier-ignore
  const block = [
    '0', 'BLOCK', '8', '0', '2', 'R', '70', '0', '10', '0', '20', '0',
    '0', 'ARC', '8', 'BL', '10', '0', '20', '0', '40', '1', '50', '0', '51', '360',
    '0', 'ENDBLK', '8', '0',
  ];
  for (const [label, extra] of [
    ['plain INSERT', []],
    ['mirrored INSERT', ['230', '-1']],
    ['rotated INSERT with negative scale', ['41', '-1', '50', '30']],
  ] as const) {
    it(`keeps 360° for a ${label}`, () => {
      const drawing = dxf(['0', 'INSERT', '8', 'L', '2', 'R', '10', '0', '20', '0', ...extra], block);
      const arc = ofType<ArcEntity>(drawing, 'arc')[0];
      expect((arc?.endAngle ?? 0) - (arc?.startAngle ?? 0)).toBeCloseTo(360, 6);
    });
  }
});

describe('K-04 split schedule rows', () => {
  it('spans from the first start to the last end for the same work-type code', () => {
    const day = 86_400_000;
    const rows: ScheduleRow[] = [
      { code: '040', name: 'ケーソン据付工（前期）', start: 10 * day, end: 20 * day },
      { code: '050', name: '上部工', start: 15 * day, end: 40 * day },
      { code: '040', name: 'ケーソン据付工（後期）', start: 30 * day, end: 45 * day },
    ];
    const row = matchScheduleRow('040', 'ケーソン据付工（5函）', rows);
    expect(row?.start).toBe(10 * day);
    expect(row?.end).toBe(45 * day);
  });
});

describe('K-05 MTEXT paragraph formatting', () => {
  it('removes lowercase paragraph codes and keeps \\P as a line break', () => {
    expect(decodeDxfText('\\pxqc;天端 +2.0')).toBe('天端 +2.0');
    expect(decodeDxfText('\\pi-3,l3;1行目\\P2行目')).toBe('1行目 2行目');
  });
});

describe('K-07 opening a case keeps the current learning', () => {
  const term = (pattern: string, code: string): DictionaryTerm => ({
    id: `learned-${code}-${pattern}`,
    pattern,
    matchType: 'exact',
    workTypeCode: code,
    confidence: 1,
    priority: 200,
    source: 'learned',
  });

  it('prefers the current term and only adds terms the current dictionary lacks', () => {
    const merged = mergeCaseDictionary([term('L', '045')], [term('L', '040'), term('M', '050')]);
    expect(merged.find((item) => item.pattern === 'L')?.workTypeCode).toBe('045');
    expect(merged.find((item) => item.pattern === 'M')?.workTypeCode).toBe('050');
    expect(merged).toHaveLength(2);
  });
});
