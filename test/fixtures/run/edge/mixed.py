"""More calls than the recording keeps, with lambdas among the ones it only counts."""


def tick(i):
    return i


def main():
    for i in range(60):
        tick(i)
        (lambda: i)()


main()
