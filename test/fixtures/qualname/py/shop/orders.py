"""Fixture for the shared path::qualname contract (throughline kb/decisions.md, D-1)."""


def place_order(cart):
    def check(item):
        return item is not None

    return [i for i in cart if check(i)]


async def fetch_stock(sku):
    return sku


class Order:
    class Line:
        def price(self):
            return 1

    def total(self):
        return sum(line.price() for line in self.lines)

    @staticmethod
    def empty():
        return Order()

    @classmethod
    def of(cls, lines):
        return cls()

    @property
    def size(self):
        return self._size

    @size.setter
    def size(self, value):
        self._size = value


def make_handler():
    class Handler:
        def handle(self, event):
            return event

    return Handler


double = lambda x: x * 2  # noqa: E731
