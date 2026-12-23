"""A time limit that runs out at a bad moment: while the recorder writes its file. The error is the program's to handle."""
import signal
import sys

armed = [True]


def handler(num, frame):
    raise TimeoutError("too slow")


def watch(event, args):
    if event == "open" and armed and str(args[0]).endswith(".jsonl"):
        armed.clear()
        signal.raise_signal(signal.SIGALRM)


def add(a, b):
    return a + b


def main():
    signal.signal(signal.SIGALRM, handler)
    x = 0
    try:
        sys.addaudithook(watch)
        for _ in range(20000):
            x = add(x, 1)
        print("never stopped")
    except TimeoutError:
        print("stopped")


main()
