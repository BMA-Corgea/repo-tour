"""A program that catches its own deep recursion, more than once."""


def down(n):
    return down(n + 1)


def after():
    return "after"


def main():
    for _ in range(2):
        try:
            down(0)
        except RecursionError as e:
            print("caught", e)
    print(after())


main()
