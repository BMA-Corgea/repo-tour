"""A time limit over code from ever new files, each by a long way round: finding out where one lies takes the recorder a while."""
import os
import signal
import time

HERE = os.path.dirname(os.path.abspath(__file__))
DEEP = HERE + ("/../" + os.path.basename(HERE)) * 400


def stop(num, frame):
    raise TimeoutError("too slow")


def one(i):
    space = {}
    exec(compile("def f():\n    return 1\n", DEEP + "/gen%d.py" % i, "exec"), space)
    return space["f"]()


def work():
    signal.setitimer(signal.ITIMER_REAL, 0.03)
    end, i = time.monotonic() + 0.2, 0
    while time.monotonic() < end:
        i += 1
        one(i)
    return "lost"


def main():
    signal.signal(signal.SIGALRM, stop)
    for _ in range(12):
        try:
            print(work())
        except TimeoutError:
            print("stopped")


main()
