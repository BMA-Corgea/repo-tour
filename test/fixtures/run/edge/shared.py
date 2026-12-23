"""Two threads add to one variable of the function that started them, while it goes on running lines."""
import threading


def main():
    n = 0
    lock = threading.Lock()

    def add():
        nonlocal n
        for _ in range(20000):
            with lock:
                n += 1

    threads = [threading.Thread(target=add) for _ in range(2)]
    for t in threads:
        t.start()
    x = 0
    while any(t.is_alive() for t in threads):
        x += 1
        x -= 1
    for t in threads:
        t.join()
    print("count", n)


main()
