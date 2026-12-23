import pytest

from app.services.images import sniff_image
from tests.api.test_plan_images import jpeg, png


def test_png() -> None:
    assert sniff_image(png(2004, 1128)) == ("image/png", 2004, 1128)


def test_jpeg_skips_segments_before_sof() -> None:
    assert sniff_image(jpeg(640, 480)) == ("image/jpeg", 640, 480)


def test_progressive_jpeg_sof2() -> None:
    data = bytearray(jpeg(10, 20))
    i = data.index(b"\xff\xc0")
    data[i + 1] = 0xC2
    assert sniff_image(bytes(data)) == ("image/jpeg", 10, 20)


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"not an image",
        b"\x89PNG\r\n\x1a\n\x00\x00",  # truncated header
        b"\xff\xd8\xff\xe0\x00",  # truncated jpeg
        b"\xff\xd8" + b"\xff\xe0\x00\x02" * 3,  # jpeg with no SOF
        b"<?xml version='1.0'?><svg/>",
    ],
)
def test_rejects(data: bytes) -> None:
    with pytest.raises(ValueError):
        sniff_image(data)


def test_rejects_zero_or_huge_dimensions() -> None:
    with pytest.raises(ValueError):
        sniff_image(png(0, 10))
    with pytest.raises(ValueError):
        sniff_image(png(30_000, 10))
