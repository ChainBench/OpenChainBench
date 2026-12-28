import { inflateSync } from "node:zlib";

export type Pixels = {
  width: number;
  height: number;
  colorAt: (x: number, y: number) => string;
};

const BYTES_PER_PIXEL = 4;

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const [dLeft, dUp, dUpLeft] = [left, up, upLeft].map((v) =>
    Math.abs(estimate - v),
  );
  if (dLeft <= dUp && dLeft <= dUpLeft) return left;
  return dUp <= dUpLeft ? up : upLeft;
}

export function decodePng(file: Buffer): Pixels {
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  if (file[24] !== 8 || file[25] !== 6 || file[28] !== 0) {
    throw new Error("only 8-bit RGBA PNGs without interlacing are supported");
  }
  const chunks: Buffer[] = [];
  for (let at = 8; at < file.length; at += file.readUInt32BE(at) + 12) {
    if (file.toString("latin1", at + 4, at + 8) === "IDAT") {
      chunks.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
    }
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * BYTES_PER_PIXEL;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const at = y * stride + i;
      const left = i >= BYTES_PER_PIXEL ? data[at - BYTES_PER_PIXEL] : 0;
      const up = y > 0 ? data[at - stride] : 0;
      const upLeft =
        y > 0 && i >= BYTES_PER_PIXEL ? data[at - stride - BYTES_PER_PIXEL] : 0;
      const predicted = [
        0,
        left,
        up,
        (left + up) >> 1,
        paeth(left, up, upLeft),
      ][filter];
      data[at] = raw[y * (stride + 1) + 1 + i] + predicted;
    }
  }
  return {
    width,
    height,
    colorAt: (x, y) => {
      const at = y * stride + x * BYTES_PER_PIXEL;
      return `#${data.toString("hex", at, at + 3)}`;
    },
  };
}
