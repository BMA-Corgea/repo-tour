"""Programs that end without Python's own ending."""
import os
import signal
import sys


def work():
    print("worked", flush=True)


def again():
    print("again", flush=True)


def main(how):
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
