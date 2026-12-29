"""Every way of asking whether something traces the program that has its answer on the spot, near and far jumps alike."""
import sys
from sys import gettrace

ask = sys.gettrace


def jumps():
    said = []
    if sys.gettrace():
        said.append("if")
    if not gettrace():
        said.append("not")
    if ask() is None:
        said.append("is none")
    if sys.gettrace() is not None:
        said.append("is not none")
    said.append(not sys.gettrace())
    said.append("a" if ask() else "b")
    while sys.gettrace():
        said.append("while")
        break
    for _ in range(2):
        if sys.gettrace() is not None:
            continue
        if sys.gettrace():
            continue
        said.append("loop")
    assert sys.gettrace() is None
    return said


def far(x):
    """A jump over more code than one byte can count."""
    if sys.gettrace():
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        return "far, traced"
    if sys.gettrace() is None:
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        x = [x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x]
        return "far, not traced"


def main():
    print(jumps(), far(1))


main()
