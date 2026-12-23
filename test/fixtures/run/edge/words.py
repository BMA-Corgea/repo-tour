"""A generator expression is not a lambda, and a generator is started, not called."""


def price(x):
    return x * 2


def total(items):
    t = 0
    for i in items:
        t += i
    return t


def numbers():
    yield 1
    yield 2


def main():
    print(total(price(x) for x in [1, 2, 3]))
    print(total(numbers()))


main()
