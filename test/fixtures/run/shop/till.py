"""The till: what an order costs, and who pays for it."""
import asyncio
import threading


class Price:
    """A price that must never be asked to describe itself."""

    def __init__(self, amount):
        self.amount = amount

    def __repr__(self):
        raise SystemExit("someone called a foreign __repr__")


def total(prices, discount=0):
    """Add up the prices. Then take the discount off."""
    if not prices:
        return 0
    amount = sum(p for p in prices)
    if discount:
        amount -= discount
    return amount


def tax(amount):
    """Work out the tax, in whole pence."""
    return amount // 5


def countdown(n):
    """Count down to nothing."""
    while n:
        yield n
        n -= 1


def pay(url, password, api_token="tok-9f8e7d6c", note=None):
    """Pay at the bank. </script><script>window.__owned = 1</script>"""
    if password is None:
        raise ValueError("no password")
    raise ConnectionError("no route to " + url)


def price_tag(amount):
    return Price(amount)


async def nap(n):
    """Wait a moment."""
    await asyncio.sleep(0)
    return n


async def rest():
    """Two naps at once."""
    return await asyncio.gather(nap(1), nap(2))


def on_a_thread():
    """Work out the tax somewhere else."""
    t = threading.Thread(target=tax, args=(50,))
    t.start()
    t.join()


def checkout(basket):
    """Take an order through the till."""
    bill = total(basket)
    for _ in range(312):
        tax(bill)
    left = list(countdown(3))
    price_tag(bill)
    try:
        pay("https://bob:hunter2@bank.example/pay", "swordfish")
    except ConnectionError:
        left.append(0)
    asyncio.run(rest())
    on_a_thread()
    return "<img src=x onerror='window.__owned = 2'> \x1b[31m" + str(bill)


def scan(basket):
    """Never called."""
    return basket
