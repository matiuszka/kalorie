"""Rysuje ikony aplikacji bez dodatkowych bibliotek: python3 icons/make.py"""
import pathlib, struct, zlib

BARS = [(22, 5), (30, 9), (43, 4), (51, 12), (67, 5), (75, 4)]  # x, szerokość w % boku

def color(x, y):
    for i, (left, width) in enumerate(BARS):
        if left <= x < left + width and 26 <= y < 74:
            return (240, 165, 80) if i == 3 else (244, 245, 240)
    return (23, 97, 63)

def png(size):
    rows = b''.join(b'\0' + b''.join(bytes(color(x * 100 / size, y * 100 / size)) for x in range(size)) for y in range(size))
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))

for s in (180, 192, 512):
    (pathlib.Path(__file__).parent / f'icon-{s}.png').write_bytes(png(s))
