"""A thread below the threading module, and a signal handler."""
import _thread
import signal
import time

done = []


def work():
    done.append(1)


def handler(num, frame):
    pass


def main():
    signal.signal(signal.SIGUSR1, handler)
    _thread.start_new_thread(work, ())
    while not done:
        time.sleep(0.01)


main()
