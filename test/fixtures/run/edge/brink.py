"""Calls that end with less and less room left on Python's stack."""
import sys


def gives():
    return [1, {"two": 3}]


def fails():
    raise KeyError("four")


def down(n, last):
    if n:
        return down(n - 1, last)
    return last()


def main():
    for last in gives, fails:
        for room in range(20):
            try:
                down(sys.getrecursionlimit() - 20 + room, last)
            except (KeyError, RecursionError):
                pass


main()
