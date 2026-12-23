"""Handlers set by a bare name or by a choice, and calls that run when an object goes."""
import sys
import weakref
from signal import SIG_IGN, SIGUSR1, signal

QUOTES = ('"""', "'")


class Node:
    pass


class Closes:
    def close(self):
        pass

    __del__ = close


def handler(num, frame):
    pass


def bye(ref):
    pass


def main():
    if sys.argv[1] == "signal":
        signal(SIGUSR1, handler)
    elif sys.argv[1] == "choice":
        signal(SIGUSR1, SIG_IGN if len(sys.argv) > 2 else handler)
    elif sys.argv[1] == "alias":
        Closes()
    else:
        weakref.ref(Node(), bye)


def last():
    """After the quotes above, this is the text that would close them."""


main()
