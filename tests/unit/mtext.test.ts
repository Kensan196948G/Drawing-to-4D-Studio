/**
 * MTEXT の回転（2026-12-05）。
 * 根拠: ezdxf src/ezdxf/entities/mtext.py — text_direction はグループコード 11（WCS の X 軸方向ベクトル）で
 * rotation（50、単位は度）より優先。R2018 以降の埋め込みオブジェクト内では 10/11 の意味が異なる。
 */
import { describe, expect, it } from 'vitest';
import { parseDxf } from '../../src/core/dxf/parser';
import type { TextEntity } from '../../src/core/types';

function mtext(fields: string[]): TextEntity | undefined {
  // prettier-ignore
  const lines = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'MTEXT', '8', 'T', '10', '5', '20', '6', '40', '1', ...fields, '1', '天端 +2.0',
    '0', 'ENDSEC', '0', 'EOF',
  ];
  return parseDxf(lines.join('\n')).entities.find((entity): entity is TextEntity => entity.type === 'text');
}

describe('MTEXT rotation', () => {
  it('uses group 50 as degrees when no direction vector is present', () => {
    expect(mtext(['50', '30'])?.rotation).toBeCloseTo(30, 6);
  });

  it('uses the x-axis direction vector (11/21) and lets it win over 50', () => {
    const text = mtext(['11', '0', '21', '1', '31', '0', '50', '0']);
    expect(text?.rotation).toBeCloseTo(90, 6);
    expect(text?.position).toEqual({ x: 5, y: 6 });
  });

  it('handles a direction vector pointing down-left', () => {
    expect(mtext(['11', '-1', '21', '-1'])?.rotation).toBeCloseTo(225, 6);
  });

  it('falls back to 50 for a zero or non-numeric direction vector', () => {
    expect(mtext(['11', '0', '21', '0', '50', '30'])?.rotation).toBeCloseTo(30, 6);
    expect(mtext(['11', 'abc', '21', '1', '50', '30'])?.rotation).toBeCloseTo(30, 6);
  });

  it('normalizes 50 into 0..360', () => {
    expect(mtext(['50', '-30'])?.rotation).toBeCloseTo(330, 6);
  });

  it('uses the direction vector when 50 is absent', () => {
    expect(mtext(['11', '1', '21', '1'])?.rotation).toBeCloseTo(45, 6);
  });

  it('rotates a block MTEXT with the INSERT rotation', () => {
    // prettier-ignore
    const lines = [
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '8', '0', '2', 'N', '70', '0', '10', '0', '20', '0',
      '0', 'MTEXT', '8', 'T', '10', '0', '20', '0', '40', '1', '11', '0', '21', '1', '1', 'A',
      '0', 'ENDBLK', '8', '0',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES', '0', 'INSERT', '8', 'L', '2', 'N', '10', '0', '20', '0', '50', '30',
      '0', 'ENDSEC', '0', 'EOF',
    ];
    const text = parseDxf(lines.join('\n')).entities.find(
      (entity): entity is TextEntity => entity.type === 'text',
    );
    expect(text?.rotation).toBeCloseTo(120, 6);
  });

  it('ignores the codes inside an R2018 embedded object', () => {
    // 埋め込みオブジェクト内では 10 が方向、11 が挿入点
    // prettier-ignore
    const text = mtext([
      '50', '45',
      '101', 'Embedded Object', '70', '1', '10', '0', '20', '1', '30', '0', '11', '99', '21', '99', '31', '0',
    ]);
    expect(text?.rotation).toBeCloseTo(45, 6);
    expect(text?.position).toEqual({ x: 5, y: 6 });
  });
});
