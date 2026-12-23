"""Handlers set by a bare name, and a call that runs when an object goes."""
import sys
import weakref
from signal import SIGUSR1, signal


class Node:
    pass


def handler(num, frame):
    pass


def bye(ref):
    pass


def main():
    if sys.argv[1] == "signal":
        signal(SIGUSR1, handler)
    else:
        weakref.ref(Node(), bye)


main()
