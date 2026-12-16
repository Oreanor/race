import { PbfWriter } from 'pbf';

export function rectangle(name, x0, y0, x1, y1, extent = 4096) {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, name);
    layer.writeVarintField(5, extent);
    layer.writeVarintField(15, 2);
    layer.writeMessage(2, (_, f) => {
      f.writeVarintField(3, 3);
      const w = 2 * (x1 - x0), h = 2 * (y1 - y0);
      const zig = v => (v << 1) ^ (v >> 31);
      f.writePackedVarint(4, [9, zig(x0), zig(y0), 26, w, 0, 0, h, w-1, 0, 15]);
    }, undefined);
  }, undefined);
  return pbf.finish().slice().buffer;
}
