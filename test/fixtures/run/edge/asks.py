"""Asks whether something traces it, as libraries do to find out if a debugger is on, and uses the answer on the spot."""
import sys


def asks():
    return sys.gettrace() is None, sys.gettrace() is not None, "yes" if sys.gettrace() else "no"


def main():
    print(*asks())


main()
