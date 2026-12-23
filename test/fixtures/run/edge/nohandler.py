"""No handler here: it never calls signal.signal(SIGINT, handler), and says so in words only."""
import signal
import weakref


class Node:
    pass


def never():
    signal.signal(signal.SIGINT, print)


def main():
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    node = Node()
    weakref.ref(node)


main()
