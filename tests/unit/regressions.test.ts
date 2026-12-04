/**
 * 2026-12-04 のレビューで見つかった解析の欠陥に対する回帰テスト。
 * いずれも MVP の対象範囲（ASCII DXF R12〜R2000、工程表CSV UTF-8/Shift_JIS）内の入力。
 */
import { describe, expect, it } from 'vitest';
import { parseDxf } from '../../src/core/dxf/parser';
import { decodeScheduleBuffer, parseScheduleCsv } from '../../src/core/schedule/csv';
import { matchScheduleRow } from '../../src/core/schedule/match';
import {
  applyElevationNotes,
  defaultElevations,
  extractElevationNotes,
} from '../../src/core/worktype/elevation';
import { buildParts } from '../../src/core/geometry/parts';
import type { Assignment, DxfDrawing, PolylineEntity, ScheduleRow } from '../../src/core/types';

function dxf(entities: string[], blocks: string[] = []): DxfDrawing {
  const lines = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '6',
    '0',
    'ENDSEC',
    ...(blocks.length ? ['0', 'SECTION', '2', 'BLOCKS', ...blocks, '0', 'ENDSEC'] : []),
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    ...entities,
    '0',
    'ENDSEC',
    '0',
    'EOF',
  ];
  return parseDxf(lines.join('\n'), 'test.dxf');
}

function polylines(drawing: DxfDrawing): PolylineEntity[] {
  return drawing.entities.filter((entity): entity is PolylineEntity => entity.type === 'polyline');
}

describe('LWPOLYLINE bulge', () => {
  it('attaches the bulge of vertex i to segment i→i+1', () => {
    const drawing = dxf([
      '0',
      'LWPOLYLINE',
      '8',
      'L',
      '90',
      '3',
      '70',
      '0',
      '10',
      '0',
      '20',
      '0',
      '42',
      '1',
      '10',
      '10',
      '20',
      '0',
      '10',
      '10',
      '20',
      '10',
    ]);
    expect(polylines(drawing)[0]?.bulges).toEqual([1, 0, 0]);
  });

  it('keeps the closing-segment bulge on the last vertex', () => {
    const drawing = dxf([
      '0',
      'LWPOLYLINE',
      '8',
      'L',
      '90',
      '3',
      '70',
      '1',
      '10',
      '0',
      '20',
      '0',
      '10',
      '10',
      '20',
      '0',
      '10',
      '10',
      '20',
      '10',
      '42',
      '0.5',
    ]);
    expect(polylines(drawing)[0]?.bulges).toEqual([0, 0, 0.5]);
  });
});

describe('legacy POLYLINE inside a BLOCK', () => {
  it('collects VERTEX records when the block is inserted', () => {
    const drawing = dxf(
      ['0', 'INSERT', '8', 'L', '2', 'BOX', '10', '100', '20', '0'],
      [
        '0',
        'BLOCK',
        '8',
        '0',
        '2',
        'BOX',
        '70',
        '0',
        '10',
        '0',
        '20',
        '0',
        '0',
        'POLYLINE',
        '8',
        'BOXL',
        '66',
        '1',
        '70',
        '1',
        '0',
        'VERTEX',
        '8',
        'BOXL',
        '10',
        '0',
        '20',
        '0',
        '0',
        'VERTEX',
        '8',
        'BOXL',
        '10',
        '5',
        '20',
        '0',
        '0',
        'VERTEX',
        '8',
        'BOXL',
        '10',
        '5',
        '20',
        '5',
        '0',
        'VERTEX',
        '8',
        'BOXL',
        '10',
        '0',
        '20',
        '5',
        '0',
        'SEQEND',
        '8',
        'BOXL',
        '0',
        'ENDBLK',
        '8',
        '0',
      ],
    );
    const found = polylines(drawing);
    expect(found).toHaveLength(1);
    expect(found[0]?.closed).toBe(true);
    expect(found[0]?.points.map((point) => point.x)).toEqual([100, 105, 105, 100]);
  });
});

describe('legacy POLYLINE vertices', () => {
  it('skips spline control points and polyface records', () => {
    const drawing = dxf([
      '0',
      'POLYLINE',
      '8',
      'L',
      '66',
      '1',
      '70',
      '1',
      '0',
      'VERTEX',
      '8',
      'L',
      '10',
      '0',
      '20',
      '0',
      '70',
      '0',
      '0',
      'VERTEX',
      '8',
      'L',
      '10',
      '99',
      '20',
      '99',
      '70',
      '16',
      '0',
      'VERTEX',
      '8',
      'L',
      '10',
      '5',
      '20',
      '0',
      '70',
      '0',
      '0',
      'VERTEX',
      '8',
      'L',
      '10',
      '5',
      '20',
      '5',
      '70',
      '0',
      '0',
      'SEQEND',
      '8',
      'L',
    ]);
    expect(polylines(drawing)[0]?.points.map((point) => point.x)).toEqual([0, 5, 5]);
  });
});

describe('elevation notes', () => {
  it('prefers the most confident note for the same work type and kind', () => {
    const drawing = dxf([
      '0',
      'TEXT',
      '8',
      'T',
      '10',
      '0',
      '20',
      '0',
      '40',
      '1',
      '1',
      'ケーソン 天端 +2.0',
      '0',
      'TEXT',
      '8',
      'T',
      '10',
      '0',
      '20',
      '5',
      '40',
      '1',
      '1',
      '天端 +5.0',
    ]);
    const notes = extractElevationNotes(drawing);
    const { elevations } = applyElevationNotes(defaultElevations(), notes);
    expect(elevations.find((entry) => entry.workTypeCode === '040')?.top).toBe(2);
  });

  it('carries the work-type hint to later notes in the same text', () => {
    const drawing = dxf([
      '0',
      'TEXT',
      '8',
      'T',
      '10',
      '0',
      '20',
      '0',
      '40',
      '1',
      '1',
      '上部工 底面 +1.0 天端 +3.5',
    ]);
    const notes = extractElevationNotes(drawing);
    expect(notes.map((note) => [note.workTypeCode, note.kind, note.value])).toEqual([
      ['050', 'bottom', 1],
      ['050', 'top', 3.5],
    ]);
    const { elevations } = applyElevationNotes(defaultElevations(), notes);
    const caisson = defaultElevations().find((entry) => entry.workTypeCode === '040');
    expect(elevations.find((entry) => entry.workTypeCode === '040')?.top).toBe(caisson?.top);
  });

  it('extracts every note from a multi-line MTEXT', () => {
    const drawing = dxf([
      '0',
      'MTEXT',
      '8',
      'T',
      '10',
      '0',
      '20',
      '0',
      '40',
      '1',
      '1',
      'ケーソン 天端 +2.0\\Pケーソン 底面 -11.0',
    ]);
    const notes = extractElevationNotes(drawing);
    expect(notes.map((note) => [note.kind, note.value])).toEqual([
      ['top', 2],
      ['bottom', -11],
    ]);
  });
});

describe('schedule matching', () => {
  const row = (name: string, code = ''): ScheduleRow => ({ code, name, start: 0, end: 86_400_000 });

  it('does not match every work type when the row name starts with a bracket', () => {
    expect(matchScheduleRow('050', '中詰工', [row('（追加）調査')])).toBeUndefined();
  });

  it('still matches by the base work name', () => {
    expect(matchScheduleRow('050', '中詰工（砂）', [row('中詰工')])?.name).toBe('中詰工');
  });
});

describe('Shift_JIS schedule CSV', () => {
  // 「工種,開始日,終了日\n準備工,2027/4/1,2027/4/28\n」を CP932 で表したバイト列
  const sjis = new Uint8Array([
    0x8d, 0x48, 0x8e, 0xed, 0x2c, 0x8a, 0x4a, 0x8e, 0x6e, 0x93, 0xfa, 0x2c, 0x8f, 0x49, 0x97, 0xb9, 0x93,
    0xfa, 0x0a, 0x8f, 0x80, 0x94, 0xf5, 0x8d, 0x48, 0x2c, 0x32, 0x30, 0x32, 0x37, 0x2f, 0x34, 0x2f, 0x31,
    0x2c, 0x32, 0x30, 0x32, 0x37, 0x2f, 0x34, 0x2f, 0x32, 0x38, 0x0a,
  ]);

  it('decodes CP932 bytes and parses the header', () => {
    const text = decodeScheduleBuffer(sjis.buffer);
    expect(text.startsWith('工種,開始日,終了日')).toBe(true);
    const schedule = parseScheduleCsv(text);
    expect(schedule.badRows).toEqual([]);
    expect(schedule.rows.map((item) => item.name)).toEqual(['準備工']);
  });

  it('keeps UTF-8 (with BOM) as is', () => {
    const utf8 = new TextEncoder().encode('﻿工種,開始日,終了日\n');
    expect(decodeScheduleBuffer(utf8.buffer)).toBe('工種,開始日,終了日\n');
  });
});

describe('open contours that cannot be closed', () => {
  it('warns even when the layer has another closed contour', () => {
    const drawing = dxf([
      '0',
      'LWPOLYLINE',
      '8',
      'MIX',
      '90',
      '4',
      '70',
      '1',
      '10',
      '0',
      '20',
      '0',
      '10',
      '10',
      '20',
      '0',
      '10',
      '10',
      '20',
      '10',
      '10',
      '0',
      '20',
      '10',
      '0',
      'LWPOLYLINE',
      '8',
      'MIX',
      '90',
      '4',
      '70',
      '0',
      '10',
      '20',
      '20',
      '0',
      '10',
      '40',
      '20',
      '0',
      '10',
      '40',
      '20',
      '20',
      '10',
      '20',
      '20',
      '15',
    ]);
    const assignment: Assignment = {
      layer: 'MIX',
      entityCounts: { line: 0, polyline: 2, circle: 0, arc: 0, text: 0, point: 0 },
      candidates: [],
      workTypeCode: '040',
      confidence: 1,
      source: 'manual',
      confirmed: true,
      excluded: false,
      notes: [],
    };
    const result = buildParts(drawing, [assignment], defaultElevations(), []);
    expect(result.parts.filter((part) => part.layer === 'MIX')).toHaveLength(1);
    expect(
      result.warnings.some((warning) => warning.layer === 'MIX' && warning.reason.includes('閉じられない')),
    ).toBe(true);
  });
});
