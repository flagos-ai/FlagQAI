import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'local'))
from workspace_server import compute_setup


class SetupTests(unittest.TestCase):
    def test_host_names_and_ports_only(self):
        with tempfile.TemporaryDirectory() as home, patch.dict(os.environ, HOME=home):
            config = Path(home)/'.ssh/config'
            config.parent.mkdir()
            config.write_text('Host *\n  User test\nHost lab alias\n  Port 2202\nHost *.invalid\nHost other\n')
            self.assertEqual(compute_setup.hosts(), [
                dict(alias='lab', port=2202), dict(alias='alias', port=2202), dict(alias='other', port=22)])

    def test_repair_is_scoped_and_reusable(self):
        with tempfile.TemporaryDirectory() as home, patch.dict(os.environ, HOME=home,
                FQ_COMPUTE_SDK_ROOT=home, PYTHONPATH=home):
            package = Path(home)/'flagquantum'
            package.mkdir()
            for name in ('torch','numpy'):
                (Path(home)/(name+'.py')).touch()
            (package/'__init__.py').write_text('run=save=load=Circuit=ExecutionOptions=object\n')
            (package/'.env').write_text('excluded')
            bundle = compute_setup.bundle()
            self.assertEqual(zipfile.ZipFile(io.BytesIO(bundle)).namelist(), ['flagquantum/__init__.py'])
            (package/'__init__.py').write_text('original=True\n')
            worker = Path(compute_setup.__file__).with_name('compute_setup_worker.py')
            import json
            output = subprocess.check_output([sys.executable, '-B', str(worker), 'repair', sys.executable], input=bundle)
            path = json.loads(output)[0]['path']
            self.assertTrue(path.startswith(str(Path(home)/'.local/share/flagqai/compute/')))
            subprocess.check_call([path,'-c','import flagquantum;assert flagquantum.run'],cwd='/')
            self.assertEqual((package/'__init__.py').read_text(),'original=True\n')
