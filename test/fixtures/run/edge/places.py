"""How many places for monitoring tools a program sees taken: in a forked child, and while Python shuts down."""
import os
import sys


def held():
    return [n for n in range(6) if sys.monitoring.get_tool(n)]


class Last:
    def __del__(self, get_tool=sys.monitoring.get_tool, write=os.write):
        write(1, b"at the end: %d held\n" % len([n for n in range(6) if get_tool(n)]))


def main():
    child = os.fork()
    if not child:
        os.write(1, b"in a child: %d held\n" % len(held()))
        os._exit(0)
    os.waitpid(child, 0)


last = Last()
main()
