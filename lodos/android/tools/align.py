#!/usr/bin/env python3
"""Merge classes.dex into the aapt2 output and write a zip-aligned APK (uncompressed entries start on 4-byte boundaries).
usage: align.py <linked.apk> <classes.dex> <out.apk>"""
import struct
import sys
import zipfile

src, dex, dst = sys.argv[1], sys.argv[2], sys.argv[3]
ALIGN = 4
STAMP = (2026, 1, 1, 0, 0, 0)

with zipfile.ZipFile(src) as zin, open(dst, 'wb') as fh:
    zout = zipfile.ZipFile(fh, 'w')

    def add(name, data, method):
        zi = zipfile.ZipInfo(name, date_time=STAMP)
        zi.compress_type = method
        zi.external_attr = 0o644 << 16
        if method == zipfile.ZIP_STORED:
            data_offset = fh.tell() + 30 + len(name.encode('utf-8'))
            zi.extra = b'\0' * ((-data_offset) % ALIGN)
        zout.writestr(zi, data)

    for info in zin.infolist():
        add(info.filename, zin.read(info.filename), info.compress_type)
    with open(dex, 'rb') as f:
        add('classes.dex', f.read(), zipfile.ZIP_DEFLATED)
    zout.close()

# verify alignment from the local headers
bad = 0
with open(dst, 'rb') as fh, zipfile.ZipFile(dst) as z:
    for info in z.infolist():
        if info.compress_type != zipfile.ZIP_STORED:
            continue
        fh.seek(info.header_offset)
        hdr = fh.read(30)
        name_len, extra_len = struct.unpack('<HH', hdr[26:30])
        if (info.header_offset + 30 + name_len + extra_len) % ALIGN:
            bad += 1
            print('MISALIGNED', info.filename)
    print('entries=%d stored_misaligned=%d' % (len(z.infolist()), bad))
sys.exit(1 if bad else 0)
