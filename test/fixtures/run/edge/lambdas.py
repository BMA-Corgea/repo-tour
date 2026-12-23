"""Two functions and a lambda that ran three times."""
double = lambda x: x * 2


def twice(x):
    return double(double(x))


def main():
    twice(2)
    double(1)


main()
