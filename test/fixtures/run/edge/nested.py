"""Comprehensions inside comprehensions, the inner expression on a line of its own."""


def cell(v):
    return v + 1


def grid(rows):
    return [
        [
            cell(v)
            for v in row
        ]
        for row in rows
    ]


def total(rows):
    return sum(
        sum(
            cell(v)
            for v in row
        )
        for row in rows
    )


def mixed(rows):
    return list(
        [
            cell(v)
            for v in row
        ]
        for row in rows
    )


def deep(rows):
    return {
        i: sum(
            max(
                cell(w)
                for w in (v, v)
            )
            for v in row
        )
        for i, row in enumerate(rows)
    }


def main(which):
    rows = [[1, 2], [3]]
    return which(rows)


main(grid)
main(total)
main(mixed)
main(deep)
