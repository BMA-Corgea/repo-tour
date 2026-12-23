"""Six threads, one after another: Python gives a new thread the number of one that has ended."""
import threading


def work(n):
    return n


def main():
    for i in range(6):
        t = threading.Thread(target=work, args=(i,))
        t.start()
        t.join()


main()
