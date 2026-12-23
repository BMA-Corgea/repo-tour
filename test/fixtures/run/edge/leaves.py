"""Programs that end without Python's own ending."""
import os
import signal
import sys


def work():
    print("worked", flush=True)


def again():
    print("again", flush=True)


def count(n):
    return n + 1


def main(how):
    if how == "many":
        total = 0
        for _ in range(9000):
            total = count(total)
        os._exit(4)
    if how == "again":
        return again()
    work()
    if how == "exit":
        os._exit(3)
    if how == "term":
        os.kill(os.getpid(), signal.SIGTERM)
    if how == "exec":
        os.execv(sys.executable, [sys.executable, __file__, "again"])


main(sys.argv[1])
