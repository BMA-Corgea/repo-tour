"""A test that swaps a function of `os` counts only the program's own calls."""
import os
from unittest import mock

calls = []
real = os.lstat


def fake(p, *a, **k):
    calls.append(str(p))
    return real(p, *a, **k)


def main():
    space = {}
    with mock.patch("os.lstat", fake):
        exec(compile("def g():\n    return 1\n", "helper.py", "exec"), space)
        space["g"]()
    print("lstat called", len(calls), "times")


main()
