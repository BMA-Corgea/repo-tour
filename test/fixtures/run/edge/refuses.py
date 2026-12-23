"""An audit hook that lets nobody open a file for writing, by the kind of error named: the recorder's own file is one."""
import sys

KIND = {"os": PermissionError, "other": RuntimeError}[sys.argv[1]]


def no_writes(event, args):
    if event == "open" and args[2] & 1:
        raise KIND("read only here")


def add(a, b):
    return a + b


def main():
    x = add(0, 0)
    sys.addaudithook(no_writes)
    for i in range(20000):
        x = add(x, i)
    print(x)


main()
