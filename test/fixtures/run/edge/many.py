"""More calls than the recording keeps."""


def tick(i):
    return i


def pair():
    yield 1
    yield 2


def main():
    for i in range(300):
        tick(i)
    for _ in range(5):
        list(pair())


main()
