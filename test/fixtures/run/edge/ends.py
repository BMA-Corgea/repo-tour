"""Ends that are easy to get wrong: two awaits on one line, and an exception that leaves a function that caught one."""
import asyncio


async def one():
    return 1


async def two():
    await asyncio.sleep(0.01)
    return 2


async def both():
    x = (await one()) + (await two())
    y = x + 1
    return y


async def work():
    try:
        int("x")
    except ValueError:
        pass
    try:
        raise KeyError("boom")
    finally:
        done = 1


def rows():
    try:
        int("x")
    except ValueError:
        pass
    try:
        yield 1
        raise KeyError("boom")
    finally:
        done = 1


def left():
    yield 1
    yield 2


def main():
    asyncio.run(both())
    try:
        asyncio.run(work())
    except KeyError:
        pass
    try:
        list(rows())
    except KeyError:
        pass
    g = left()
    next(g)
    g.close()


main()
