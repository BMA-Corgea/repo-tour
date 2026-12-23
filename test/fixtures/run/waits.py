import asyncio


def inner():
    x = yield 1
    yield x
    return "done"


def outer():
    got = yield from inner()
    return "outer " + got


def stubborn():
    """Catches it."""
    try:
        yield 1
    except KeyError:
        return "caught"


def fragile():
    yield 1
    return "never"


async def wait():
    await asyncio.sleep(0)
    return 7


print(list(outer()))
for g in (stubborn(), fragile()):
    next(g)
    try:
        g.throw(KeyError("k"))
    except (StopIteration, KeyError) as e:
        print(type(e).__name__)
print(asyncio.run(wait()))
