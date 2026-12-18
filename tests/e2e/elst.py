"""Sets the audio track's edit in an MP4: its media time (in the track's own timescale), the place
where its sound is said to start, and how long it plays: SECONDS, or `stream` for all of the stream
from there on (as VEGAS writes it). Used by make_media.sh to lay AAC out as the 0.2.8 timing check
needs it; the rest of the file is left as it is.

  python3 elst.py file.mp4 MEDIA_TIME SECONDS|stream
"""
import struct, sys

CONTAINERS = {b'moov', b'trak', b'mdia', b'minf', b'stbl', b'edts'}


def boxes(data, start, end):
    pos = start
    while pos + 8 <= end:
        size, typ = struct.unpack('>I4s', data[pos:pos + 8])
        hdr = 8
        if size == 1:
            size, hdr = struct.unpack('>Q', data[pos + 8:pos + 16])[0], 16
        elif size == 0:
            size = end - pos
        yield pos, hdr, size, typ
        pos += size


def tracks(data):
    for pos, hdr, size, typ in boxes(data, 0, len(data)):
        if typ == b'moov':
            for p2, h2, s2, t2 in boxes(data, pos + hdr, pos + size):
                if t2 == b'trak':
                    yield p2, h2, s2


def timescale(data, start, end, kind):
    """The timescale of the first `mvhd` or `mdhd` box in data[start:end], and an `mdhd`'s duration."""
    i = data.find(kind, start, end)
    version = data[i + 4]
    at = i + 4 + 4 + (16 if version == 1 else 8)
    scale = struct.unpack('>I', data[at:at + 4])[0]
    duration = struct.unpack('>Q' if version == 1 else '>I', data[at + 4:at + (12 if version == 1 else 8)])[0]
    return scale, duration


def main(path, media_time, seconds):
    data = bytearray(open(path, 'rb').read())
    movie, _ = timescale(data, 0, len(data), b'mvhd')
    for pos, hdr, size in tracks(data):
        trak = bytes(data[pos:pos + size])
        if b'soun' not in trak:
            continue
        for p2, h2, s2, t2 in boxes(data, pos + hdr, pos + size):
            if t2 != b'edts':
                continue
            for p3, h3, s3, t3 in boxes(data, p2 + h2, p2 + s2):
                if t3 != b'elst':
                    continue
                version = data[p3 + h3]
                count = struct.unpack('>I', data[p3 + h3 + 4:p3 + h3 + 8])[0]
                assert count == 1, 'one edit expected'
                scale, length = timescale(data, pos, pos + size, b'mdhd')
                span = (length - media_time) / scale if seconds == 'stream' else float(seconds)
                wide = 8 if version == 1 else 4
                at = p3 + h3 + 8
                data[at:at + wide] = struct.pack('>Q' if version == 1 else '>I', round(span * movie))
                data[at + wide:at + 2 * wide] = struct.pack('>q' if version == 1 else '>i', media_time)
                open(path, 'wb').write(data)
                return
    sys.exit(f'{path}: no audio edit list')


if __name__ == '__main__':
    main(sys.argv[1], int(sys.argv[2]), sys.argv[3])
