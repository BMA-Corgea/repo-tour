"""Modules of the program's own that share a name with ones the recorder needs."""
import json
import opcode


def main():
    print(opcode.run([1, opcode.PUSH]), json.dump_it(3))


main()
