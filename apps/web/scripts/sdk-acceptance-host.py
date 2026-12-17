"""CI-only preview fault host. Never used by the production launcher."""
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'packages/quantum-workspace/local'))
from workspace_server.experiments import ExperimentImports

control = Path(os.environ['FQ_E2E_CONTROL_DIR']).resolve()
original = ExperimentImports.import_file


def import_file(self, *args, **kwargs):
    if (control / 'preview-offline').exists():
        raise ValueError('Acceptance preview outage; original file retained.')
    return original(self, *args, **kwargs)


ExperimentImports.import_file = import_file
# Exercise the production stream, PTY, input and resize handlers without SSH credentials.
from workspace_server import remote_terminal
from workspace_server.remote_files import RemoteFiles

original_exchange = RemoteFiles.exchange
original_shell = remote_terminal.shell_command
terminal_host = 'terminal.fixture.invalid'


def fixture_exchange(config, request, control_path=None):
    if config['ssh_target'] != terminal_host:
        return original_exchange(config, request, control_path)
    if request['action'] == 'open':
        return dict(root='/home/research/bell', identity=[0, 1],
                    entries=[dict(name='bell.py', directory=False)])
    if request['action'] == 'read':
        return dict(source='import flagquantum as fq\n\ncircuit = fq.Circuit(2)\ncircuit.h(0)\ncircuit.cx(0, 1)\n', version='0' * 64)
    return dict(error='Read-only test project')


def fixture_shell(binding, agent=None, bridge=None, control_path=None):
    if binding[1]['ssh_target'] == terminal_host:
        return [sys.executable, '-I', '-u', str(Path(__file__).with_name('terminal-fixture.py'))]
    return original_shell(binding, agent, bridge, control_path)


RemoteFiles.exchange = staticmethod(fixture_exchange)
remote_terminal.shell_command = fixture_shell
sys.path.insert(0, str(root / 'packages/quantum-workspace'))
from serve import main
main()
