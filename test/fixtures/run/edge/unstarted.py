"""Generators and coroutines that are made and never started: none of their lines runs."""
import sys


def never():
    yield 1


async def nor():
    return 1


async def neither():
    yield 1


def tick():
    return 1


def handled():
    try:
        raise KeyError("x")
    except KeyError:
        pass
    yield 1
    yield 2


def main(n):
    for _ in range(n):
        tick()
    kept = never()
    never().close()
    dropped = never()
    del dropped
    thrown = never()
    try:
        thrown.throw(ValueError("x"))
    except ValueError:
        pass
    nor().close()
    neither()
    g = handled()
    next(g)
    g.close()
    del kept


main(int(sys.argv[1]))
