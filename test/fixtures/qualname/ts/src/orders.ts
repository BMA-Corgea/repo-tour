// Fixture for the shared path::qualname contract (throughline kb/decisions.md, D-1).

export function placeOrder(cart: string[]): string[] {
  function check(item: string): boolean {
    return item.length > 0;
  }
  return cart.filter((i) => check(i));
}

export const unitPrice = (sku: string): number => sku.length;

export class Order {
  private lines: number[] = [];
  private _size = 0;

  constructor(lines: number[]) {
    this.lines = lines;
  }

  total(): number {
    return this.lines.reduce((a, b) => a + b, 0);
  }

  static empty(): Order {
    return new Order([]);
  }

  get size(): number {
    return this._size;
  }

  set size(value: number) {
    this._size = value;
  }

  onChange = (): void => {
    this._size += 1;
  };
}

export const HANDLERS = {
  croissants(n: number): number {
    return n * 2;
  },
  bagels: (n: number): number => n + 1,
};

export function makeShop() {
  class Shop {
    open(): boolean {
      return true;
    }
  }
  return new Shop();
}
