"""Exercise the actual PTY and bootstrap with a local shell in place of SSH."""
from pathlib import Path
import os
import base64
import select
import shlex
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'local'))
from workspace_server.remote_terminal import RemoteTerminals, Shell, shell_command, dimensions


class TerminalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = (Path(tmp.name) / "A 'quoted' 目录").resolve()
        self.root.mkdir()
        info = self.root.stat()
        self.binding = ('saved-node', {'remote_python': sys.executable, 'ssh_port': 2222,
            'ssh_target': 'user@cluster.invalid', 'ssh_identity': '/tmp/a key'},
            str(self.root), [info.st_dev, info.st_ino])
        service = Mock()
        service.binding.return_value = self.binding
        self.manager = RemoteTerminals(service)
        self.addCleanup(self.manager.close)
        self.request = dict(session='workspace', rows=24, cols=80)
        self.env = patch.dict(os.environ, {'SHELL':'/bin/sh', 'ENV':'', 'PS1':'ready> '})
        self.env.start()
        self.addCleanup(self.env.stop)

    def start(self):
        command = shell_command(self.binding)
        self.assertEqual(command[:4], ['ssh','-tt','-e','none'])
        self.assertIn('StrictHostKeyChecking=yes', command)
        self.assertIn('ForwardAgent=no', command)
        self.assertEqual(command[-2], 'user@cluster.invalid')
        self.assertNotIn(str(self.root), command[-1])
        with patch('workspace_server.remote_terminal.shell_command', return_value=shlex.split(command[-1])):
            key, shell = self.manager.start(self.request)
        self.addCleanup(self.dispose, key, shell)
        return key, shell

    def dispose(self, key, shell):
        if key in self.manager.active:
            shell.stop()
            os.close(shell.master)

    def receive(self, shell, sentinel):
        data = b''
        end = time.monotonic() + 5
        while sentinel not in data and time.monotonic() < end:
            if select.select([shell.master], [], [], .2)[0]:
                chunk = os.read(shell.master, 4096)
                if not chunk:
                    break
                data += chunk
        self.assertIn(sentinel, data)
        return data

    def test_python_debugger_breakpoint_inspect_and_step(self):
        import hashlib
        src = self.root/'sample.py'
        src.write_text('x = 40\ny = x + 2\nprint(y)\n')
        debug = dict(path=src.name,version=hashlib.sha256(src.read_bytes()).hexdigest(),lines=[2])
        cmd=shlex.split(shell_command(self.binding,debug=debug)[-1])
        with patch('workspace_server.remote_terminal.shell_command',return_value=cmd):
            key,shell = self.manager.start(dict(self.request,debug=debug))
        self.addCleanup(self.dispose,key,shell)
        self.receive(shell,b'(Pdb)')
        for command,expected in [('continue','y = x + 2'),('p locals()',"'x': 40"),('next','print(y)'),('where','sample.py')]:
            shell.control(dict(action='input',text=command+'\r'))
            self.assertIn(expected.encode(),self.receive(shell,b'(Pdb)'))
        shell.control(dict(action='input',text='quit\r'))
        with self.assertRaises(ValueError):
            shell_command(self.binding,debug={**debug,'path':'../other.py'})

    def test_agent_starts_in_project_using_managed_install(self):
        home = self.root.parent
        managed = home / '.local/share/flagqai/agents/bin'
        managed.mkdir(parents=True)
        for agent in ('codex', 'dsh'):
            exe = managed / agent
            exe.write_text('#!/bin/sh\necho "$PWD:$0"\n')
            exe.chmod(0o700)
            with patch.dict(os.environ, {'HOME': str(home)}):
                cmd = shlex.split(shell_command(self.binding, agent)[-1])
                with patch('workspace_server.remote_terminal.shell_command', return_value=cmd):
                    key, shell = self.manager.start(dict(self.request, agent=agent))
                self.addCleanup(self.dispose, key, shell)
                self.receive(shell, f'{self.root}:{exe}'.encode())

    def test_model_bridge_stays_out_of_arguments_and_files(self):
        home = self.root.parent
        managed = home / '.local/share/flagqai/agents/bin'
        managed.mkdir(parents=True)
        for agent in ('codex','dsh'):
            binary = managed / agent
            binary.write_text("""#!/bin/sh
test "${#FQ_TERMINAL_RELAY}" = 64 || exit 2
case "$*" in *"$FQ_TERMINAL_RELAY"*) exit 3;; esac
if test "$1" = "--patch"; then
    grep -q "$FQ_TERMINAL_RELAY" "$2" && exit 4
    grep -q "FQ_TERMINAL_RELAY" "$2" || exit 5
fi
echo ready
""")
            binary.chmod(0o700)
            secret = b'a'*64
            bridge = Mock(port=50923, socket='/tmp/test.sock', secret=secret+b'\n',
                          config=dict(model='sample',api='openai-completions',port=50923))
            command = shell_command(self.binding, agent, bridge)
            self.assertIn('127.0.0.1:50923:/tmp/test.sock',command)
            self.assertNotIn(secret.decode(), ' '.join(command))
            with patch.dict(os.environ, {'HOME':str(home)}):
                shell = Shell('test',shlex.split(command[-1]),dimensions(self.request),bridge)
            try:
                events = list(shell.events())
                text = b''.join(base64.b64decode(e['output']) for e in events if 'output' in e)
                self.assertNotIn(secret,text)
                self.assertIn(b'ready',text)
                self.assertEqual(events[-1]['exit'],0)
            finally:
                shell.stop()
                os.close(shell.master)
            bridge.close.assert_called_once()

    def test_model_rejects_untrusted_parameters(self):
        for choice in ({}, {'route':'test','model':'m','baseURL':'https://other.invalid'}, {'route':'test','model':'a\nb'}):
            with self.assertRaisesRegex(ValueError,'saved local model'):
                self.manager.start(dict(self.request,agent='dsh',localModel=choice))

    def test_only_plain_pty_can_borrow_file_connection(self):
        path = '/tmp/fixture/socket'
        shell = shell_command(self.binding, control_path=path)
        self.assertEqual(shell[shell.index('-S') + 1], path)
        self.assertIn('ControlMaster=no', shell)
        for agent in ('dsh', 'codex'):
            self.assertNotIn(path, shell_command(self.binding, agent, control_path=path))
            bridge = Mock(port=12345, socket='/tmp/fixture/model', config={})
            command = shell_command(self.binding, agent, bridge, control_path=path)
            self.assertNotIn(path, command)
            self.assertEqual(command[command.index('-S') + 1], 'none')

    def test_reject_unknown_agent_before_ssh(self):
        for name in ('sh', 'codex --help', '../dsh', ['codex']):
            with self.assertRaisesRegex(ValueError, 'Unsupported remote Agent'):
                self.manager.start(dict(self.request, agent=name))

    def test_workspace_environment_resize_and_exit(self):
        key, shell = self.start()
        self.receive(shell, b'ready>')
        def send(**data):
            self.manager.control(dict(terminal=key, session='workspace', **data))
        send(action='resize', rows=34, cols=116)
        send(action='input', text='export FQ_TEST=alpha; pwd; stty size\r')
        output = self.receive(shell,b'34 116')
        self.assertIn(str(self.root).encode(), output)
        send(action='input', text='echo "value-$FQ_TEST"\r')
        self.receive(shell,b'value-alpha')
        send(action='input', text='exit 7\r')
        self.assertEqual(shell.process.wait(timeout=3), 7)
        self.assertEqual(list(shell.events())[-1]['exit'],7)

    def test_limits_and_isolation(self):
        key,shell = self.start()
        self.start()
        self.start()
        with self.assertRaises(ValueError): self.manager.start(self.request)
        with self.assertRaises(ValueError):
            self.manager.control(dict(terminal=key, session='other', action='close'))
        with self.assertRaises(ValueError):
            self.manager.control(dict(terminal=key,session='workspace', action='resize', cols=-10, rows=2))
        self.manager.control(dict(terminal=key,session='workspace',action='close'))
        self.assertIsNotNone(shell.process.poll())

    def test_disconnect_reaps_process(self):
        key,shell = self.start()
        handler=Mock()
        handler.wfile.write.side_effect=BrokenPipeError()
        self.manager.stream(handler,key,shell)
        self.assertNotIn(key,self.manager.active)
        self.assertIsNotNone(shell.process.poll())

    def test_replaced_directory_is_not_used(self):
        self.root.rename(self.root.with_name('old'))
        self.root.mkdir()
        _, shell = self.start()
        self.receive(shell,b'Remote folder changed')
        self.assertNotEqual(shell.process.wait(timeout=3),0)
