"""Identify uploaded images from their bytes — never trust the filename or the Content-Type header."""

import struct

MAX_SIDE_PX = 20_000
_PNG_SIG = b"\x89PNG\r\n\x1a\n"
# SOF markers carry the frame size; C4 (DHT), C8 (JPG ext) and CC (DAC) share the range but are not frames.
_SOF = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}


def _check(mime: str, w: int, h: int) -> tuple[str, int, int]:
    if not (0 < w <= MAX_SIDE_PX and 0 < h <= MAX_SIDE_PX):
        raise ValueError("image dimensions out of range")
    return mime, w, h


def _png(data: bytes) -> tuple[str, int, int]:
    if len(data) < 24 or data[12:16] != b"IHDR":
        raise ValueError("truncated PNG")
    w, h = struct.unpack(">II", data[16:24])
    return _check("image/png", w, h)


def _jpeg(data: bytes) -> tuple[str, int, int]:
    i = 2
    while i + 4 <= len(data):
        if data[i] != 0xFF:
            raise ValueError("bad JPEG marker")
        marker = data[i + 1]
        if marker == 0xFF:  # fill byte
            i += 1
            continue
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:  # standalone markers
            i += 2
            continue
        (length,) = struct.unpack(">H", data[i + 2 : i + 4])
        if length < 2:
            raise ValueError("bad JPEG segment")
        if marker in _SOF:
            if i + 9 > len(data):
                break
            h, w = struct.unpack(">HH", data[i + 5 : i + 9])
            return _check("image/jpeg", w, h)
        if marker == 0xD9:
            break
        i += 2 + length
    raise ValueError("JPEG has no frame header")


def sniff_image(data: bytes) -> tuple[str, int, int]:
    """Return (mime, width_px, height_px) for PNG/JPEG data, or raise ValueError."""
    if data.startswith(_PNG_SIG):
        return _png(data)
    if data.startswith(b"\xff\xd8"):
        return _jpeg(data)
    raise ValueError("not a PNG or JPEG image")
