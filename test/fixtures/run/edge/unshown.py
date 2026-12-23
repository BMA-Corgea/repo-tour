"""Everything a page could show that was only in memory: arguments, returns, an error, touched files, the command."""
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
    try:
        open("/nowhere/" + "mem-" + "file")
    except OSError:
        return None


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
