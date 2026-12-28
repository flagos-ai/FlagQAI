"""Launcher readiness and process ownership; no model calls or SSH needed."""
import importlib.util
from pathlib import Path
import shlex
import subprocess
import tempfile
import unittest
import json
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('workspace_dev', Path(__file__).resolve().parents[1] / 'dev.py')
dev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dev)

class LauncherTests(unittest.TestCase):
    def test_local_archive_reader_survives_restart_and_environment_can_override_it(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder); local=root/'.flagqai/quantum-workspace'; local.mkdir(parents=True)
            (local/'settings.json').write_text(json.dumps({'experiment_python':'/saved/reader'}))
            with patch.dict(dev.os.environ, {}, clear=True):
                self.assertEqual(dev.WorkspaceSettings.from_root(root).experiment_python, '/saved/reader')
            with patch.dict(dev.os.environ, {'FQ_EXPERIMENT_PYTHON':'/explicit/reader'}, clear=True):
                self.assertEqual(dev.WorkspaceSettings.from_root(root).experiment_python, '/explicit/reader')
    def test_editor_only_start_reports_missing_compute_without_starting_an_agent(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder); (root / 'assets').mkdir(); (root / 'assets/app.mjs').write_text('')
            settings = dev.WorkspaceSettings(root, root / 'jobs', compute_transport='ssh')
            with patch.object(dev, 'agent_status', side_effect=AssertionError('Agent probe disabled')), patch.object(dev, 'sdk_status', return_value=None):
                checks = dev.preflight(settings, no_agent=True)
            self.assertFalse(any(level == 'ERROR' for level, _ in checks))
            self.assertTrue(any(level == 'WARN' and 'FQ_SSH_TARGET' in text for level, text in checks))
            self.assertTrue(any('FQ_EXPERIMENT_PYTHON' in text for _, text in checks))
    def test_missing_build_and_unrelated_agent_listener_are_explicit_errors(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder); settings=dev.WorkspaceSettings(root, root/'jobs')
            with patch.object(dev, 'agent_status', return_value='invalid'), patch.object(dev, 'sdk_status', return_value=None), patch.object(dev.subprocess, 'check_output', return_value='v24.0.0'):
                errors=[text for level,text in dev.preflight(settings) if level=='ERROR']
            self.assertTrue(any('Web assets missing' in text for text in errors))
            self.assertTrue(any('will not be replaced' in text for text in errors))
    def test_remote_interpreter_and_probe_are_single_quoted_shell_arguments(self):
        interpreter='/opt/python env/bin/python; echo unsafe'
        command=['ssh','user@example.invalid']
        result=Mock(stdout='{"version":"0.4.0","save_load":true}\n')
        with patch.object(dev.subprocess, 'run', return_value=result) as run:
            self.assertIn('save/load ready',dev.sdk_status(command,remote_python=interpreter))
        invocation=run.call_args.args[0]
        self.assertEqual(invocation[:2],command)
        words=shlex.split(invocation[2])
        self.assertEqual(words[0],interpreter)
        self.assertEqual(words[1],'-c')
        self.assertIn('import json,flagquantum',words[2])
    def test_cleanup_only_terminates_owned_running_children(self):
        running=Mock(pid=10001); running.poll.return_value=None
        exited=Mock(pid=10002); exited.poll.return_value=0
        with patch.object(dev.os, 'killpg', create=True) as killpg:
            dev.stop_owned([running,exited])
            if dev.os.name == 'posix': killpg.assert_called_once_with(10001,dev.signal.SIGTERM)
            else: running.terminate.assert_called_once()
        exited.terminate.assert_not_called()
        stuck=Mock(pid=10003); stuck.poll.return_value=None
        stuck.wait.side_effect=[subprocess.TimeoutExpired('test',5),0]
        with patch.object(dev.os,'killpg',create=True) as killpg:
            dev.stop_owned([stuck])
            if dev.os.name == 'posix': self.assertEqual(killpg.call_args.args,(10003,dev.signal.SIGKILL))
            else: stuck.kill.assert_called_once()
    def test_invalid_ports_are_rejected(self):
        for value in [0,65536,-1]:
            with self.assertRaises(ValueError):dev.port(value)
        self.assertEqual(dev.port('4188'),4188)

class ExternalAgentTests(unittest.TestCase):
    def setUp(self):
        self.settings = dev.WorkspaceSettings(Path('/web'), Path('/jobs'))

    def test_discovery_honors_overrides_and_never_runs_the_binaries(self):
        with tempfile.TemporaryDirectory() as folder:
            custom = Path(folder) / 'custom-cli'
            for target in (custom, Path(folder) / 'claude', Path(folder) / 'codex'):
                target.write_text('invalid executable')
                target.chmod(0o755)
            with patch.dict(dev.os.environ, {'PATH': folder, 'FQ_CODEX_EXECUTABLE': str(custom)}, clear=True):
                found = dev.discover_agents()
                self.assertEqual(found, {'FQ_CODEX_EXECUTABLE': str(custom),
                                         'FQ_CLAUDE_EXECUTABLE': str(Path(folder) / 'claude')})
                dev.os.environ['FQ_CLAUDE_EXECUTABLE'] = str(custom) + '-missing'
                self.assertNotIn('FQ_CLAUDE_EXECUTABLE', dev.discover_agents())

    def test_no_binaries_leaves_dsh_only(self):
        with patch.object(dev.subprocess, 'Popen') as start:
            self.assertIsNone(dev.start_external(self.settings, {}, []))
            start.assert_not_called()

    def test_ready_signal_belongs_to_the_spawned_service(self):
        child = Mock()
        child.poll.return_value = None
        children = []
        def launch(command, **options):
            self.assertEqual(options['env']['FQ_EXTERNAL_AGENT_PORT'], '0')
            self.assertEqual(options['env']['FQ_CODEX_EXECUTABLE'], '/bin/codex')
            (Path(command[-1]) / 'ready-43210').touch()
            return child
        with patch.object(dev.subprocess, 'Popen', side_effect=launch):
            actual = dev.start_external(self.settings, {'FQ_CODEX_EXECUTABLE': '/bin/codex'}, children)
        self.assertEqual(actual, 43210)
        self.assertEqual(children, [child])

    def test_automatic_failure_is_optional_but_configured_port_is_strict(self):
        failed = Mock()
        failed.poll.return_value = 1
        with patch.object(dev.subprocess, 'Popen', return_value=failed):
            children = []
            self.assertIsNone(dev.start_external(self.settings, {'FQ_CLAUDE_EXECUTABLE': '/bin/claude'}, children))
            explicit = dev.WorkspaceSettings(Path('/web'), Path('/jobs'), external_agent_port=45555)
            with self.assertRaisesRegex(RuntimeError, '45555'):
                dev.start_external(explicit, {}, children)
            self.assertEqual(children, [])

    def test_disable_flags_do_not_start_or_forward_an_external_service(self):
        for flag in ('--no-agent', '--no-external-agent'):
            child = Mock(returncode=0)
            child.poll.return_value = 0
            with patch.object(dev.sys, 'argv', ['dev.py', flag]), patch.object(dev.signal, 'signal'), \
                 patch.dict(dev.os.environ, {'FQ_EXTERNAL_AGENT_PORT': '45555'}), \
                 patch.object(dev, 'preflight', return_value=[]), patch.object(dev, 'agent_status', return_value='ready'), \
                 patch.object(dev, 'discover_agents') as discover, patch.object(dev, 'socket'), \
                 patch.object(dev.subprocess, 'Popen', return_value=child) as start:
                self.assertEqual(dev.main(), 0)
                discover.assert_not_called()
                self.assertEqual(start.call_count, 1)
                self.assertNotIn('FQ_EXTERNAL_AGENT_PORT', start.call_args.kwargs['env'])

class ManagedRuntimeTests(unittest.TestCase):
    def test_source_wins_and_installed_package_must_match_protocol(self):
        from workspace_server import runtime
        self.assertTrue(runtime.PROTOCOL)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / 'checkout'
            package = Path(folder) / 'global'
            entry = package / 'bin/flagqai.js'
            version = package / 'lib/flagqai-platform/sdk/index.mjs'
            for path in (entry, version, package / 'lib/types/index.js'):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            entry.chmod(0o755)
            (package / 'package.json').write_text('{"name":"@flagqai/cli"}')
            with patch.object(runtime.shutil, 'which', return_value=str(entry)):
                self.assertEqual(runtime.native_cli(root), (None, 'incompatible'))
                version.write_text('export const FLAGQAI_SDK_PROTOCOL_VERSION = "%s";' % runtime.PROTOCOL)
                self.assertEqual(runtime.native_cli(root), (package.resolve(), 'installed'))
                (package / 'package.json').write_text('{"name":"other"}')
                self.assertEqual(runtime.native_cli(root), (None, 'invalid-install'))
                for path in ('bin/flagqai.js', 'lib/types/index.js'):
                    file = root / 'apps/cli' / path
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.touch()
                self.assertEqual(runtime.native_cli(root), (root / 'apps/cli', 'source'))

    def test_supervisor_retries_only_owned_process_and_stops_after_three(self):
        children = []
        manager = dev.NativeAgent(Path('/test'), 4096, children)
        with patch.object(dev, 'agent_status', return_value='offline'), \
             patch.object(dev.time, 'monotonic') as clock, \
             patch.object(dev.subprocess, 'Popen') as start:
            start.return_value.poll.return_value = 1
            for tick in range(20):
                clock.return_value = tick
                manager.tick()
            self.assertTrue(manager.disabled)
            self.assertEqual(start.call_count, 4)
            self.assertEqual(children, [])

    def test_supervisor_does_not_take_over_a_reused_port(self):
        manager = dev.NativeAgent(Path('/test'), 4096, [])
        with patch.object(dev, 'agent_status', return_value='ready'), patch.object(dev.subprocess, 'Popen') as launch:
            manager.tick()
            launch.assert_not_called()

    def test_health_rejects_mismatch_and_empty_backends(self):
        from workspace_server import runtime
        with patch.object(runtime, 'HTTPConnection') as client:
            response = client.return_value.getresponse.return_value
            response.status = 200
            for protocol, count, expected in [('wrong', 1, 'incompatible'), (runtime.PROTOCOL, 0, 'no-backend'),
                                               (runtime.PROTOCOL, True, 'invalid'), (runtime.PROTOCOL, 1, 'ready')]:
                response.read.return_value = json.dumps(dict(product='FlagQAI', status='ready',
                    protocolVersion=protocol, backendCount=count))
                self.assertEqual(runtime.agent_status(4096), expected)

    def test_missing_native_build_allows_editor_but_doctor_fails(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'assets').mkdir()
            (root / 'assets/app.mjs').touch()
            child = Mock(returncode=0)
            child.poll.return_value = 0
            with patch.dict(dev.os.environ, {'FQ_WEB_ROOT': str(root)}), \
                 patch.object(dev, 'native_cli', return_value=(None, 'missing')), \
                 patch.object(dev, 'agent_status', return_value='offline'), patch.object(dev, 'sdk_status', return_value=None), \
                 patch.object(dev.signal, 'signal'), patch.object(dev, 'socket'), \
                 patch.object(dev.subprocess, 'check_output', return_value='v24.0.0'), \
                 patch.object(dev.subprocess, 'Popen', return_value=child) as start:
                with patch.object(dev.sys, 'argv', ['dev.py', '--check']):
                    self.assertEqual(dev.main(), 1)
                    start.assert_not_called()
                with patch.object(dev.sys, 'argv', ['dev.py']):
                    self.assertEqual(dev.main(), 0)
                    self.assertEqual(start.call_count, 1)
                    self.assertEqual(start.call_args.kwargs['env']['FQ_RUNTIME_MODE'], 'missing')
