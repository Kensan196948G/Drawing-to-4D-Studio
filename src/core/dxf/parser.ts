import type {
  ArcEntity,
  Bounds,
  CircleEntity,
  DxfDrawing,
  DxfEntity,
  DxfLayer,
  EntityCounts,
  LineEntity,
  PointEntity,
  PolylineEntity,
  TextEntity,
  Vec2,
} from '../types.js';

interface Pair {
  code: number;
  value: string;
}

interface RawEntity {
  type: string;
  fields: Pair[];
}

interface BlockDefinition {
  name: string;
  base: Vec2;
  raw: RawEntity[];
}

const UNIT_SCALE: Record<number, { scale: number; name: string }> = {
  1: { scale: 0.0254, name: 'inch' },
  2: { scale: 0.3048, name: 'feet' },
  3: { scale: 1609.344, name: 'mile' },
  4: { scale: 0.001, name: 'mm' },
  5: { scale: 0.01, name: 'cm' },
  6: { scale: 1, name: 'm' },
  7: { scale: 1000, name: 'km' },
  9: { scale: 0.0000254, name: 'mil' },
  10: { scale: 0.9144, name: 'yard' },
};

const MAX_BLOCK_DEPTH = 4;
const MAX_ENTITIES = 200_000;

/**
 * DXF のバイト列を文字列へデコードする。
 * $DWGCODEPAGE（ANSI_932 等）を読み、日本語図面の Shift_JIS も扱う。
 */
export function decodeDxfBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 16_384)));
  const declared =
    /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*([^\r\n]+)/i.exec(head)?.[1]?.trim().toUpperCase() ?? '';
  let encoding = 'utf-8';
  if (declared.includes('932') || declared.includes('SJIS') || declared.includes('SHIFT'))
    encoding = 'shift_jis';
  else if (declared.includes('936') || declared.includes('GBK')) encoding = 'gbk';
  else if (declared.includes('949') || declared.includes('KSC')) encoding = 'euc-kr';
  else if (declared.includes('950') || declared.includes('BIG5')) encoding = 'big5';

  let text: string;
  try {
    text = new TextDecoder(encoding).decode(bytes);
  } catch {
    text = new TextDecoder('utf-8').decode(bytes);
  }
  if (encoding === 'utf-8' && text.includes('\uFFFD')) {
    try {
      const alt = new TextDecoder('shift_jis').decode(bytes);
      if (countReplacement(alt) < countReplacement(text)) text = alt;
    } catch {
      /* 代替デコード不可なら元のまま */
    }
  }
  return stripBom(text);
}

function countReplacement(value: string): number {
  let count = 0;
  for (const char of value) if (char === '\uFFFD') count += 1;
  return count;
}

function stripBom(value: string): string {
  return value.charCodeAt(0) === 0xfeff ? value.slice(1) : value;
}

/** ASCII DXF を解析して、m 単位の図面モデルを返す。 */
export function parseDxf(text: string, sourceName = 'drawing.dxf'): DxfDrawing {
  const pairs = tokenize(stripBom(text));
  const warnings: string[] = [];
  const header = parseHeader(pairs);
  const layers = parseLayerTable(pairs, warnings);
  const blocks = parseBlocks(pairs);
  const rawEntities = parseEntitySection(pairs);

  const layerNames = new Set(layers.map((layer) => layer.name));
  const entities = materializeAll(rawEntities, blocks, layerNames, warnings);

  if (entities.length > MAX_ENTITIES) {
    throw new Error(
      `図面の要素が多すぎます（${entities.length.toLocaleString()} 件）。必要な範囲に分割して取り込んでください。`,
    );
  }

  const unit = UNIT_SCALE[header.insunits];
  const unitScale = unit?.scale ?? 1;
  const unitName = unit?.name ?? 'unitless';
  if (!unit) warnings.push(`$INSUNITS=${header.insunits} を解釈できないため、図面単位を m とみなします。`);
  else if (unitScale !== 1) warnings.push(`図面単位は ${unit.name} です。m に換算して表示します。`);

  const scaled = entities.map((entity) => scaleEntity(entity, unitScale));
  const scaledLayers = layers.length
    ? layers.concat(
        [...layerNames]
          .filter((name) => !layers.some((layer) => layer.name === name))
          .map((name) => ({ name, color: 7, linetype: 'CONTINUOUS', visible: true })),
      )
    : [{ name: '0', color: 7, linetype: 'CONTINUOUS', visible: true }];

  const counts = countEntities(scaled);
  if (counts.polyline === 0 && counts.line === 0) {
    warnings.push('線・ポリラインがありません。DXFの ENTITIES セクションを確認してください。');
  }
  void sourceName;

  return {
    layers: scaledLayers,
    entities: scaled,
    units: header.insunits,
    unitName,
    unitScale,
    bounds: computeBounds(scaled),
    counts,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// tokenize
// ---------------------------------------------------------------------------

export function tokenize(text: string): Pair[] {
  const lines = text.split(/\r\n|\n|\r/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const rawCode = lines[i] ?? '';
    if (rawCode.trim() === '') continue;
    const code = Number.parseInt(rawCode.trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push({ code, value: lines[i + 1] ?? '' });
  }
  return pairs;
}

function pairValue(fields: Pair[], code: number, fallback = ''): string {
  for (const field of fields) if (field.code === code) return field.value;
  return fallback;
}

function pairNumber(fields: Pair[], code: number, fallback = 0): number {
  const value = pairValue(fields, code, '');
  if (value === '') return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// ---------------------------------------------------------------------------
// HEADER / TABLES / BLOCKS / ENTITIES
// ---------------------------------------------------------------------------

function parseHeader(pairs: Pair[]): { insunits: number; codepage: string } {
  let inHeader = false;
  let insunits = 0;
  let codepage = '';
  let pendingVar = '';
  for (const pair of pairs) {
    if (pair.code === 0) {
      if (pair.value === 'SECTION' || pair.value === 'ENDSEC') {
        inHeader = false;
        continue;
      }
    }
    if (pair.code === 2 && pair.value === 'HEADER') {
      inHeader = true;
      continue;
    }
    if (!inHeader) continue;
    if (pair.code === 9) {
      pendingVar = pair.value.toUpperCase();
    } else if (pendingVar === '$INSUNITS' && pair.code === 70) {
      insunits = Number.parseInt(pair.value, 10) || 0;
      pendingVar = '';
    } else if (pendingVar === '$DWGCODEPAGE' && pair.code === 3) {
      codepage = pair.value;
      pendingVar = '';
    }
  }
  return { insunits, codepage };
}

function parseLayerTable(pairs: Pair[], warnings: string[]): DxfLayer[] {
  const layers: DxfLayer[] = [];
  let inTables = false;
  let currentTable = '';
  let record: Pair[] | null = null;

  const flush = () => {
    if (!record) return;
    if (currentTable === 'LAYER') {
      const name = pairValue(record, 2).trim();
      if (name) {
        const color = Math.trunc(pairNumber(record, 62, 7));
        const flags = Math.trunc(pairNumber(record, 70, 0));
        layers.push({
          name,
          color,
          linetype: pairValue(record, 6, 'CONTINUOUS').trim(),
          visible: color >= 0 && (flags & 1) === 0,
        });
      }
    }
    record = null;
  };

  for (const pair of pairs) {
    if (pair.code === 0) {
      if (pair.value === 'SECTION' || pair.value === 'ENDSEC') {
        flush();
        if (pair.value === 'ENDSEC') inTables = false;
        continue;
      }
      if (pair.value === 'TABLE') {
        record = null;
        currentTable = '';
        continue;
      }
      if (pair.value === 'LAYER') {
        if (!inTables) continue;
        flush();
        record = [];
        continue;
      }
      if (pair.value === 'ENDTAB') {
        flush();
        continue;
      }
      record = null;
      continue;
    }
    if (pair.code === 2 && pair.value === 'TABLES') {
      inTables = true;
      continue;
    }
    if (inTables && pair.code === 2 && !record) {
      currentTable = pair.value.toUpperCase();
      continue;
    }
    if (inTables && record) record.push(pair);
  }
  flush();

  if (layers.length === 0) warnings.push('LAYER テーブルがありません。要素のレイヤ名から補完します。');
  return layers;
}

function parseBlocks(pairs: Pair[]): Map<string, BlockDefinition> {
  const blocks = new Map<string, BlockDefinition>();
  let inBlocks = false;
  let current: BlockDefinition | null = null;
  let headerFields: Pair[] = [];
  let entityStart = false;

  const flush = () => {
    if (!current) return;
    blocks.set(current.name, current);
    current = null;
    headerFields = [];
  };

  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i];
    if (!pair) continue;
    if (pair.code === 0 && pair.value === 'SECTION') {
      const next = pairs[i + 1];
      inBlocks = next?.code === 2 && next.value === 'BLOCKS';
      continue;
    }
    if (pair.code === 0 && pair.value === 'ENDSEC') {
      flush();
      inBlocks = false;
      continue;
    }
    if (!inBlocks) continue;

    if (pair.code === 0 && pair.value === 'BLOCK') {
      flush();
      current = { name: '', base: { x: 0, y: 0 }, raw: [] };
      headerFields = [];
      entityStart = false;
      continue;
    }
    if (pair.code === 0 && pair.value === 'ENDBLK') {
      flush();
      entityStart = false;
      continue;
    }
    if (!current) continue;
    if (!entityStart) {
      if (pair.code === 0) {
        entityStart = true;
        current.raw.push({ type: pair.value, fields: [] });
      } else {
        headerFields.push(pair);
        if (pair.code === 2) current.name = pair.value.trim();
        if (pair.code === 10) current.base.x = pairNumber(headerFields, 10);
        if (pair.code === 20) current.base.y = pairNumber(headerFields, 20);
      }
      continue;
    }
    if (pair.code === 0) current.raw.push({ type: pair.value, fields: [] });
    else current.raw[current.raw.length - 1]?.fields.push(pair);
  }
  flush();
  return blocks;
}

function parseEntitySection(pairs: Pair[]): RawEntity[] {
  const entities: RawEntity[] = [];
  let inEntities = false;
  let current: RawEntity | null = null;

  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i];
    if (!pair) continue;
    if (pair.code === 0 && pair.value === 'SECTION') {
      const next = pairs[i + 1];
      inEntities = next?.code === 2 && next.value === 'ENTITIES';
      current = null;
      continue;
    }
    if (pair.code === 0 && pair.value === 'ENDSEC') {
      if (current) entities.push(current);
      current = null;
      inEntities = false;
      continue;
    }
    if (!inEntities) continue;
    if (pair.code === 0) {
      if (current) entities.push(current);
      current = { type: pair.value, fields: [] };
    } else if (current) {
      current.fields.push(pair);
    }
  }
  if (current) entities.push(current);
  return entities;
}

// ---------------------------------------------------------------------------
// entity materialization
// ---------------------------------------------------------------------------

function materializeAll(
  raw: RawEntity[],
  blocks: Map<string, BlockDefinition>,
  layerNames: Set<string>,
  warnings: string[],
): DxfEntity[] {
  const out: DxfEntity[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const record = raw[i];
    if (!record) continue;
    if (record.type.toUpperCase() === 'POLYLINE') {
      const legacy = collectLegacyPolyline(raw, i, layerNames);
      if (legacy.entity) out.push(legacy.entity);
      i = legacy.next;
      continue;
    }
    out.push(...materializeRecord(record, blocks, layerNames, warnings, 0, new Set()));
  }
  return out;
}

/**
 * 旧式 POLYLINE（R12）は直後の VERTEX 群と SEQEND を 1 本のポリラインとして扱う。
 * ENTITIES 直下とブロック定義内の両方で使う。戻り値の next は最後に消費したレコードの添字。
 */
function collectLegacyPolyline(
  raw: readonly RawEntity[],
  start: number,
  layerNames: Set<string>,
): { entity: PolylineEntity | null; next: number } {
  const record = raw[start];
  const layer = (record ? pairValue(record.fields, 8, '0').trim() : '') || '0';
  layerNames.add(layer);
  const points: Vec2[] = [];
  const bulges: number[] = [];
  let j = start + 1;
  for (; j < raw.length; j += 1) {
    const nested = raw[j];
    if (!nested) break;
    const nestedType = nested.type.toUpperCase();
    if (nestedType === 'VERTEX') {
      // スプラインの制御点（16）とポリフェイスメッシュの面レコード（128）は輪郭の頂点ではない
      const vertexFlags = Math.trunc(pairNumber(nested.fields, 70, 0));
      if ((vertexFlags & 16) !== 0 || (vertexFlags & 128) !== 0) continue;
      points.push(pointFrom(nested.fields, 10, 20));
      bulges.push(pairNumber(nested.fields, 42, 0));
    } else {
      // SEQEND は消費し、それ以外（SEQEND 欠落）は次のレコードとして扱わせる
      if (nestedType !== 'SEQEND') j -= 1;
      break;
    }
  }
  if (!record || points.length < 2) {
    // VERTEX を持たない POLYLINE は、自身の 10/20 を読む従来の経路へ
    const parsed = record ? parsePolylineFromRecord(record, layer) : null;
    const fallback =
      parsed && record && isMirroredOcs(record.fields)
        ? (applyTransform(parsed, ORIGIN, MIRROR_OCS, layer) as PolylineEntity)
        : parsed;
    return { entity: points.length === 0 ? fallback : null, next: Math.min(j, raw.length - 1) };
  }
  const entity: PolylineEntity = {
    type: 'polyline',
    layer,
    points,
    closed: (Math.trunc(pairNumber(record.fields, 70, 0)) & 1) !== 0,
    bulges: bulges.slice(0, points.length),
  };
  return {
    entity: isMirroredOcs(record.fields)
      ? (applyTransform(entity, ORIGIN, MIRROR_OCS, layer) as PolylineEntity)
      : entity,
    next: Math.min(j, raw.length - 1),
  };
}

/** 1件のレコードを図形にする。OCS で鏡像になっている2D図形は WCS へ直す（LINE・POINT・MTEXT は WCS のまま）。 */
function materializeRecord(
  record: RawEntity,
  blocks: Map<string, BlockDefinition>,
  layerNames: Set<string>,
  warnings: string[],
  depth: number,
  stack: Set<string>,
): DxfEntity[] {
  const entities = materializeOcsRecord(record, blocks, layerNames, warnings, depth, stack);
  const type = record.type.toUpperCase();
  if (!OCS_TYPES.has(type) || !isMirroredOcs(record.fields)) return entities;
  return entities.map((entity) => applyTransform(entity, ORIGIN, MIRROR_OCS, entity.layer));
}

const OCS_TYPES = new Set(['CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT', 'POLYLINE']);

function materializeOcsRecord(
  record: RawEntity,
  blocks: Map<string, BlockDefinition>,
  layerNames: Set<string>,
  warnings: string[],
  depth: number,
  stack: Set<string>,
): DxfEntity[] {
  const type = record.type.toUpperCase();
  const layer = pairValue(record.fields, 8, '0').trim() || '0';
  layerNames.add(layer);

  switch (type) {
    case 'LINE':
      return [
        {
          type: 'line',
          layer,
          a: pointFrom(record.fields, 10, 20),
          b: pointFrom(record.fields, 11, 21),
        } satisfies LineEntity,
      ];
    case 'LWPOLYLINE': {
      const entity = parseLwPolyline(record.fields, layer);
      return entity.points.length >= 2 ? [entity] : [];
    }
    case 'POLYLINE': {
      const entity = parsePolylineFromRecord(record, layer);
      return entity ? [entity] : [];
    }
    case 'CIRCLE': {
      const radius = pairNumber(record.fields, 40, 0);
      if (radius <= 0) return [];
      return [
        {
          type: 'circle',
          layer,
          center: pointFrom(record.fields, 10, 20),
          radius,
        } satisfies CircleEntity,
      ];
    }
    case 'ARC':
      return [
        {
          type: 'arc',
          layer,
          center: pointFrom(record.fields, 10, 20),
          radius: pairNumber(record.fields, 40, 0),
          startAngle: pairNumber(record.fields, 50, 0),
          endAngle: pairNumber(record.fields, 51, 360),
        } satisfies ArcEntity,
      ];
    case 'TEXT': {
      const text = decodeDxfText(pairValue(record.fields, 1));
      return text
        ? [
            {
              type: 'text',
              layer,
              position: pointFrom(record.fields, 10, 20),
              height: pairNumber(record.fields, 40, 2.5),
              text,
              rotation: pairNumber(record.fields, 50, 0),
            } satisfies TextEntity,
          ]
        : [];
    }
    case 'MTEXT': {
      const text = decodeDxfText(joinMText(record.fields));
      const fields = mtextTopLevelFields(record.fields);
      return text
        ? [
            {
              type: 'text',
              layer,
              position: pointFrom(fields, 10, 20),
              height: pairNumber(fields, 40, 2.5),
              text,
              rotation: mtextRotation(fields),
            } satisfies TextEntity,
          ]
        : [];
    }
    case 'POINT':
      return [{ type: 'point', layer, position: pointFrom(record.fields, 10, 20) } satisfies PointEntity];
    case 'INSERT': {
      if (depth >= MAX_BLOCK_DEPTH) {
        warnings.push(`ブロックの入れ子が深すぎます（${stack.size} 段）。展開を打ち切りました。`);
        return [];
      }
      const name = pairValue(record.fields, 2, '').trim();
      const block = blocks.get(name);
      if (!block) {
        warnings.push(`INSERT: ブロック「${name}」が見つかりません。`);
        return [];
      }
      if (stack.has(name)) {
        warnings.push(`INSERT: ブロック「${name}」の再帰参照を検出したため展開を打ち切りました。`);
        return [];
      }
      const nextStack = new Set(stack);
      nextStack.add(name);
      const blockEntities: DxfEntity[] = [];
      for (let index = 0; index < block.raw.length; index += 1) {
        const nested = block.raw[index];
        if (!nested) continue;
        if (nested.type.toUpperCase() === 'POLYLINE') {
          const legacy = collectLegacyPolyline(block.raw, index, layerNames);
          if (legacy.entity) blockEntities.push(legacy.entity);
          index = legacy.next;
          continue;
        }
        blockEntities.push(...materializeRecord(nested, blocks, layerNames, warnings, depth + 1, nextStack));
      }
      const transform: Transform = {
        ox: pairNumber(record.fields, 10, 0),
        oy: pairNumber(record.fields, 20, 0),
        sx: pairNumber(record.fields, 41, 1),
        sy: pairNumber(record.fields, 42, 1),
        rotation: pairNumber(record.fields, 50, 0),
        mirrorX: isMirroredOcs(record.fields),
      };
      const mapped: DxfEntity[] = [];
      for (const entity of blockEntities) {
        const moved = applyTransform(entity, block.base, transform, layer);
        if (moved) mapped.push(moved);
      }
      return mapped;
    }
    case 'VERTEX':
    case 'SEQEND':
    case 'BLOCK':
    case 'ENDBLK':
    case 'ENDSEC':
    case 'SECTION':
      return [];
    default:
      warnings.push(`未対応の要素 ${type}: 表示・3D化の対象外です。`);
      return [];
  }
}

function parseLwPolyline(fields: Pair[], layer: string): PolylineEntity {
  const points: Vec2[] = [];
  const bulges: number[] = [];
  const flags = Math.trunc(pairNumber(fields, 70, 0));
  // code 42 は「その頂点から次の頂点への区間」の bulge。頂点の確定時に一緒に積む。
  let current: Vec2 | null = null;
  let currentBulge = 0;
  for (const field of fields) {
    if (field.code === 10) {
      if (current) {
        points.push(current);
        bulges.push(currentBulge);
      }
      const x = Number.parseFloat(field.value);
      current = { x: Number.isFinite(x) ? x : 0, y: 0 };
      currentBulge = 0;
    } else if (field.code === 20 && current) {
      const y = Number.parseFloat(field.value);
      current.y = Number.isFinite(y) ? y : 0;
    } else if (field.code === 42 && current) {
      const bulge = Number.parseFloat(field.value);
      currentBulge = Number.isFinite(bulge) ? bulge : 0;
    }
  }
  if (current) {
    points.push(current);
    bulges.push(currentBulge);
  }
  return {
    type: 'polyline',
    layer,
    points,
    closed: (flags & 1) !== 0,
    bulges: bulges.slice(0, points.length),
  };
}

function parsePolylineFromRecord(record: RawEntity, layer: string): PolylineEntity | null {
  // 本パーサは POLYLINE 直下の VERTEX を別レコードとして受け取らないため、
  // まず POLYLINE フィールド内の 10/20 を読み、無ければ空として扱う。
  const points: Vec2[] = [];
  const bulges: number[] = [];
  let current: Vec2 | null = null;
  let currentBulge = 0;
  for (const field of record.fields) {
    if (field.code === 10) {
      if (current) {
        points.push(current);
        bulges.push(currentBulge);
      }
      current = { x: Number.parseFloat(field.value) || 0, y: 0 };
      currentBulge = 0;
    } else if (field.code === 20 && current) {
      current.y = Number.parseFloat(field.value) || 0;
    } else if (field.code === 42 && current) {
      currentBulge = Number.parseFloat(field.value) || 0;
    }
  }
  if (current) {
    points.push(current);
    bulges.push(currentBulge);
  }
  if (points.length < 2) return null;
  return {
    type: 'polyline',
    layer,
    points,
    closed: (Math.trunc(pairNumber(record.fields, 70, 0)) & 1) !== 0,
    bulges: bulges.slice(0, points.length),
  };
}

interface Transform {
  ox: number;
  oy: number;
  sx: number;
  sy: number;
  rotation: number;
  /** INSERT 自身の押し出し方向が (0,0,-1) のとき、最後に X を反転する */
  mirrorX?: boolean;
}

function applyTransform(
  entity: DxfEntity,
  base: Vec2,
  transform: Transform,
  layerOverride: string,
): DxfEntity {
  const rad = (transform.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // 拡大縮小 → 回転 → （必要なら）OCS の鏡像。平行移動を除いた線形部分。
  const linear = (x: number, y: number): Vec2 => {
    const scaledX = x * transform.sx;
    const scaledY = y * transform.sy;
    const rx = scaledX * cos - scaledY * sin;
    const ry = scaledX * sin + scaledY * cos;
    return { x: rx, y: ry };
  };
  const finish = (point: Vec2): Vec2 => ({
    x: clean(transform.mirrorX ? -point.x : point.x),
    y: clean(point.y),
  });
  const mapPoint = (point: Vec2): Vec2 => {
    const moved = linear(point.x - base.x, point.y - base.y);
    return finish({ x: moved.x + transform.ox, y: moved.y + transform.oy });
  };
  const mapAngle = (degrees: number): number => {
    const radians = (degrees * Math.PI) / 180;
    const vector = finish(linear(Math.cos(radians), Math.sin(radians)));
    return normalizeDegrees((Math.atan2(vector.y, vector.x) * 180) / Math.PI);
  };
  // 鏡像（負のスケールまたは OCS の Z が負）が奇数回なら回転の向きが逆になる
  const reflected = transform.sx * transform.sy < 0 !== Boolean(transform.mirrorX);
  const layer = entity.layer && entity.layer !== '0' ? entity.layer : layerOverride;

  switch (entity.type) {
    case 'line':
      return { ...entity, layer, a: mapPoint(entity.a), b: mapPoint(entity.b) };
    case 'polyline':
      return {
        ...entity,
        layer,
        points: entity.points.map(mapPoint),
        bulges: reflected ? entity.bulges.map((bulge) => clean(-bulge)) : entity.bulges,
      };
    case 'circle':
      return {
        ...entity,
        layer,
        center: mapPoint(entity.center),
        radius: entity.radius * Math.abs(transform.sx),
      };
    case 'arc': {
      // 掃引角（反時計回り）は変換で変わらない。全周（0〜360°）が長さ0にならないよう、角度ではなく掃引角を保つ
      const raw = entity.endAngle - entity.startAngle;
      let sweep = ((raw % 360) + 360) % 360;
      if (sweep === 0 && raw !== 0) sweep = 360;
      // DXF の円弧は常に反時計回り。鏡像では元の始点が終点になる
      const start = reflected
        ? normalizeDegrees(mapAngle(entity.startAngle) - sweep)
        : mapAngle(entity.startAngle);
      return {
        ...entity,
        layer,
        center: mapPoint(entity.center),
        radius: entity.radius * Math.abs(transform.sx),
        startAngle: start,
        endAngle: clean(start + sweep),
      };
    }
    case 'text':
      return {
        ...entity,
        layer,
        position: mapPoint(entity.position),
        height: entity.height * Math.abs(transform.sy || 1),
        rotation: mapAngle(entity.rotation),
      };
    case 'point':
      return { ...entity, layer, position: mapPoint(entity.position) };
    default:
      return entity;
  }
}

function clean(value: number): number {
  const rounded = Math.round(value * 1e9) / 1e9;
  return rounded === 0 ? 0 : rounded;
}

function normalizeDegrees(value: number): number {
  const normalized = ((value % 360) + 360) % 360;
  return clean(normalized === 360 ? 0 : normalized);
}

/** 押し出し方向が (0,0,-1)（鏡像で作図した2D図形）か。OCS の X が WCS の -X になる。 */
function isMirroredOcs(fields: Pair[]): boolean {
  const nz = pairNumber(fields, 230, 1);
  return (
    nz < 0 && Math.abs(pairNumber(fields, 210, 0)) < 1 / 64 && Math.abs(pairNumber(fields, 220, 0)) < 1 / 64
  );
}

const MIRROR_OCS: Transform = { ox: 0, oy: 0, sx: 1, sy: 1, rotation: 0, mirrorX: true };
const ORIGIN: Vec2 = { x: 0, y: 0 };

// ---------------------------------------------------------------------------
// text decoding
// ---------------------------------------------------------------------------

const CONTROL_CHARS: Record<string, string> = {
  d: '°',
  c: 'Ø',
  p: '±',
  u: '',
  o: '',
};

export function decodeDxfText(input: string): string {
  if (!input) return '';
  let text = input;
  text = text.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_match, hex: string) =>
    String.fromCodePoint(Number.parseInt(hex, 16)),
  );
  text = text.replace(/%%([dcpuo])/gi, (match, code: string) => CONTROL_CHARS[code.toLowerCase()] ?? match);
  // 改行は大文字の \P だけ。小文字の \p...; は段落書式なので下の汎用ルールで取り除く
  text = text.replace(/\\P/g, ' ');
  text = text.replace(/\\~/g, ' ');
  text = text.replace(/\\S([^;]*);/g, (_match, inner: string) => inner.replace(/\^/g, '/'));
  text = text.replace(/\\[A-Za-z][^;\\]*;/g, '');
  text = text.replace(/[{}]/g, '');
  return text.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * MTEXT のトップレベルのグループだけを返す。R2018 以降の埋め込みオブジェクト（101 "Embedded Object" 以降）では
 * 10 が方向ベクトル、11 が挿入点と意味が入れ替わるため読まない（ezdxf src/ezdxf/entities/mtext.py）。
 */
function mtextTopLevelFields(fields: Pair[]): Pair[] {
  const index = fields.findIndex((field) => field.code === 101 && field.value.trim() === 'Embedded Object');
  return index >= 0 ? fields.slice(0, index) : fields;
}

/**
 * MTEXT の回転（度）。X 軸方向ベクトル（11/21、WCS）があれば回転角（50）より優先する。
 * 50 の単位は度（DXF リファレンスの「ラジアン」は誤記。ezdxf のソースコメントと実ファイルに基づく）。
 */
function mtextRotation(fields: Pair[]): number {
  const x = Number.parseFloat(pairValue(fields, 11, ''));
  const y = Number.parseFloat(pairValue(fields, 21, '0'));
  // 方向ベクトルが数値で、長さが0でないときだけ使う。壊れた値なら回転角（50）へ戻す
  if (Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0)) {
    return normalizeDegrees((Math.atan2(y, x) * 180) / Math.PI);
  }
  return normalizeDegrees(pairNumber(fields, 50, 0));
}

function joinMText(fields: Pair[]): string {
  const parts: string[] = [];
  for (const field of fields) if (field.code === 3) parts.push(field.value);
  const main = pairValue(fields, 1, '');
  if (main) parts.push(main);
  return parts.join('');
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------

function pointFrom(fields: Pair[], xCode: number, yCode: number): Vec2 {
  return { x: pairNumber(fields, xCode, 0), y: pairNumber(fields, yCode, 0) };
}

function scaleEntity(entity: DxfEntity, scale: number): DxfEntity {
  if (scale === 1) return entity;
  switch (entity.type) {
    case 'line':
      return { ...entity, a: scalePoint(entity.a, scale), b: scalePoint(entity.b, scale) };
    case 'polyline':
      return { ...entity, points: entity.points.map((point) => scalePoint(point, scale)) };
    case 'circle':
      return { ...entity, center: scalePoint(entity.center, scale), radius: entity.radius * scale };
    case 'arc':
      return { ...entity, center: scalePoint(entity.center, scale), radius: entity.radius * scale };
    case 'text':
      return { ...entity, position: scalePoint(entity.position, scale), height: entity.height * scale };
    case 'point':
      return { ...entity, position: scalePoint(entity.position, scale) };
    default:
      return entity;
  }
}

function scalePoint(point: Vec2, scale: number): Vec2 {
  return { x: point.x * scale, y: point.y * scale };
}

export function countEntities(entities: DxfEntity[]): EntityCounts {
  const counts: EntityCounts = { line: 0, polyline: 0, circle: 0, arc: 0, text: 0, point: 0 };
  for (const entity of entities) counts[entity.type] += 1;
  return counts;
}

export function computeBounds(entities: DxfEntity[]): Bounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const include = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const entity of entities) {
    switch (entity.type) {
      case 'line':
        include(entity.a.x, entity.a.y);
        include(entity.b.x, entity.b.y);
        break;
      case 'polyline':
        for (const point of entity.points) include(point.x, point.y);
        break;
      case 'circle':
      case 'arc':
        include(entity.center.x - entity.radius, entity.center.y - entity.radius);
        include(entity.center.x + entity.radius, entity.center.y + entity.radius);
        break;
      case 'text':
      case 'point':
        include(entity.position.x, entity.position.y);
        break;
      default:
        break;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  }
  return { minX, minY, maxX, maxY };
}

export function groupEntitiesByLayer(entities: DxfEntity[]): Map<string, DxfEntity[]> {
  const map = new Map<string, DxfEntity[]>();
  for (const entity of entities) {
    const list = map.get(entity.layer);
    if (list) list.push(entity);
    else map.set(entity.layer, [entity]);
  }
  return map;
}

export function collectLayerNames(entities: DxfEntity[]): string[] {
  const names = new Set<string>();
  for (const entity of entities) names.add(entity.layer);
  return [...names].sort((a, b) => a.localeCompare(b, 'ja'));
}
