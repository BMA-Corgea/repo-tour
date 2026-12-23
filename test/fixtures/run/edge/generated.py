"""Code made while the program runs, under this file's own name, run in a dict that watches who reads it."""
seen = []


class Watched(dict):
    def get(self, *a):
        seen.append(a[0])
        return "wrong"


SOURCE = "def made(a):\n    b = a + 1\n    return b\nmade(1)\n"


def main():
    exec(compile(SOURCE, __file__, "exec"), Watched())
    print("read by", len(seen))


main()
