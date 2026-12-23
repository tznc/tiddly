// A zip of text files, stored without compression. Every zip header is a list
// of 16-bit little-endian numbers.
const UTF8_NAMES = 0x0800;
const JAN_1_1980 = 33;

const crc32 = (bytes: Uint8Array) => {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc;
};

const u32 = (value: number) => [value & 0xffff, value >>> 16];

export const zip = (files: Record<string, string>) => {
  const entries: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let listed = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = new TextEncoder().encode(path);
    const body = new TextEncoder().encode(text);
    const size = u32(body.length);
    const about = [20, UTF8_NAMES, 0, 0, JAN_1_1980, ...u32(crc32(body)), ...size, ...size, name.length, 0];
    entries.push(Uint16Array.of(...u32(0x04034b50), ...about), name, body);
    directory.push(Uint16Array.of(...u32(0x02014b50), 20, ...about, 0, 0, 0, 0, 0, ...u32(offset)), name);
    offset += 30 + name.length + body.length;
    listed += 46 + name.length;
  }
  const count = directory.length / 2;
  const end = Uint16Array.of(...u32(0x06054b50), 0, 0, count, count, ...u32(listed), ...u32(offset), 0);
  return new Blob([...entries, ...directory, end]);
};
