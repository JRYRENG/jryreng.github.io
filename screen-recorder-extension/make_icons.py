# Generates the extension icons (red record dot on a dark rounded square). Pure stdlib.
import zlib, struct, math
def png(size, path):
    rows = []
    c = (size - 1) / 2
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            # rounded square background
            r = size * 0.22
            dx = max(abs(x - c) - (c - r), 0); dy = max(abs(y - c) - (c - r), 0)
            inside_bg = math.hypot(dx, dy) <= r
            d = math.hypot(x - c, y - c)
            if d <= size * 0.28:
                px = (229, 57, 53, 255)
            elif d <= size * 0.36:
                px = (245, 245, 245, 255)
            elif inside_bg:
                px = (32, 33, 36, 255)
            else:
                px = (0, 0, 0, 0)
            row += bytes(px)
        rows.append(bytes(row))
    raw = b"".join(rows)
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) \
        + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    open(path, "wb").write(data)
for s in (16, 32, 48, 128):
    png(s, f"icons/icon{s}.png")
