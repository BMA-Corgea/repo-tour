"""A debugger takes over for a while and gives back."""
import sys


def one():
    return 1


def two():
    return 2


def three():
    return 3


def main():
    one()
    ours = sys.gettrace()
    sys.settrace(lambda *a: None)
    two()
    sys.settrace(ours)
    three()


main()
