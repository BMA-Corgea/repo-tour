"""Runs until a signal ends it."""
import time


def work():
    print("working", flush=True)
    time.sleep(30)


work()
