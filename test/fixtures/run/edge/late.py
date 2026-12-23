"""What first runs after the recording is full, and a generator whose every step could be taken for a call."""


def tick(i):
    return i


def steps():
    yield 1
    yield 2
    yield 3


def after():
    return 1


def main():
    for i in range(60):
        tick(i)
    list(steps())
    after()


main()
