"""A debugger takes over for a while and gives back."""
import sys


def one():
    return 1


def two():
    return 2


def three():
    return 3


def quiet():
    ours = sys.gettrace()
    sys.settrace(None)
    a = 1
    b = 2
    sys.settrace(ours)
    return a + b


def main():
    quiet()
    one()
    ours = sys.gettrace()
    sys.settrace(lambda *a: None)
    two()
    sys.settrace(ours)
    three()


main()
