"""A stop at a function's 551st call. The recorder keeps values for the first 500."""
import sqlite3


def reach(i):
    return sqlite3.connect(":memory:")


def step(i):
    if i == 550:
        reach(i)
    return -i


def main():
    for i in range(600):
        step(i)


main()
