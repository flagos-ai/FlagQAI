"""Deterministic test-only PTY peer. Input is never evaluated."""
import os

print('Remote workspace test')
while True:
    command = input('research@cluster:~/bell $ ')
    if command == 'exit':
        break
    if command == 'size':
        print('width:', os.get_terminal_size().columns)
    elif command == 'pwd':
        print('/home/research/bell')
    else:
        print('Received:', command)
