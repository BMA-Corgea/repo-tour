"""Everything a page could show that was only in memory: arguments, returns, an error, names it touched, the command."""
import socket
import sqlite3
import subprocess
import sys


class Refused(Exception):
    pass


def argument(plain, *rest, **named):
    return len(rest)


def returned():
    return "mem-" + "return"


def steps():
    yield "mem-" + "yield"


def touched():
    m = "mem-"
    sqlite3.connect("file:" + m + "base?mode=memory", uri=True).close()
    for reach in (lambda: open("/nowhere/" + m + "file"), lambda: subprocess.Popen(["/nowhere/" + m + "program"]),
                  lambda: socket.socket(socket.AF_UNIX).connect("/nowhere/" + m + "host")):
        try:
            reach()
        except OSError:
            pass


def fails():
    raise Refused("mem-" + "error")


def main():
    m = "mem-"
    argument(m + "arg", m + "rest", password=m + "named")
    argument(sys.argv[1:])
    returned()
    list(steps())
    touched()
    try:
        fails()
    except Refused:
        pass


main()
