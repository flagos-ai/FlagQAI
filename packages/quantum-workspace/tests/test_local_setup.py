"""Exercise setup with a temporary host SDK and no downloads or model calls."""
from pathlib import Path
import os
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'local'))
from workspace_server import local_setup
from workspace_server.config import WorkspaceSettings
from workspace_server.compute_environments import ComputeEnvironments


class LocalSetupTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        sdk = self.root / 'sdk/flagquantum'
        sdk.mkdir(parents=True)
        (sdk / '__init__.py').write_text('# isolated fixture')
        self.environments = ComputeEnvironments(WorkspaceSettings(
            self.root, self.root / 'jobs', compute_transport='local', local_python='/old/python'))
        for context in (patch.dict(os.environ, FQ_COMPUTE_SDK_ROOT=str(sdk.parent)),
                        patch.object(local_setup.shutil, 'which', return_value='/tools/uv'),
                        patch.object(local_setup.shutil, 'disk_usage', return_value=Mock(free=4*1024**3))):
            context.start()
            self.addCleanup(context.stop)

    def test_installs_in_a_new_environment_and_activates_after_check(self):
        def check(config, runs):
            self.assertEqual(self.environments.revision, 0)
            self.assertNotEqual(config['local_python'], '/old/python')
            self.assertTrue(list(self.root.glob('local-cpu-*/**/site-packages/flagquantum/__init__.py')))
            import time
            self.environments.checked['received'] = (time.monotonic(), config, 0)
            return {'check_id': 'received'}
        with patch.object(local_setup.subprocess, 'run') as run, patch.object(self.environments, 'check', check):
            self.assertTrue(local_setup.provision(self.environments, None, 0)['ok'])
            self.assertEqual(run.call_count, 2)
            self.assertIn('torch==2.13.0', run.call_args.args[0])
            self.assertEqual(self.environments.revision, 1)
            self.assertIn('local-cpu-', self.environments.config['local_python'])

    def test_failed_check_removes_only_new_environment(self):
        with patch.object(local_setup.subprocess, 'run'), patch.object(self.environments, 'check', side_effect=ValueError):
            with self.assertRaises(ValueError):
                local_setup.provision(self.environments, None, 0)
        self.assertEqual(self.environments.config['local_python'], '/old/python')
        self.assertFalse(list(self.root.glob('local-cpu-*')))

    def test_low_space_and_stale_revision_do_not_download(self):
        with patch.object(local_setup.subprocess, 'run') as run, \
             patch.object(local_setup.shutil, 'disk_usage', return_value=Mock(free=1000)):
            for revision, reason in [(0, 'disk'), (1, 'changed')]:
                with self.assertRaisesRegex(ValueError, reason):
                    local_setup.provision(self.environments, None, revision)
            run.assert_not_called()
