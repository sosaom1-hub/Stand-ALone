from app.services.geometry import point_in_polygon

SQUARE = [[0, 0], [4, 0], [4, 4], [0, 4]]
L_SHAPE = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]]


def test_point_in_polygon() -> None:
    assert point_in_polygon(2, 2, SQUARE)
    assert not point_in_polygon(5, 2, SQUARE)
    assert point_in_polygon(0, 2, SQUARE)  # on the edge counts as inside
    assert point_in_polygon(0.5, 3, L_SHAPE)
    assert not point_in_polygon(3, 3, L_SHAPE)  # the notch of the L
