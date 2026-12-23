def cells(xs):
    lazy = (
        str(x)
        for x in xs
    )
    return list(lazy)


def nested(rows):
    return [
        sum(
            v * 2
            for v in row
        )
        for row in rows
    ]


def later(xs):
    return (
        abs(x)
        for x in xs
    )


def read(gen):
    return sum(gen)


cells([1])
cells([])
nested([[1, 2], [3]])
read(later([-1, -2]))
