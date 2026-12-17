import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'local'))
from workspace_server.config import WorkspaceSettings
from workspace_server.projects import Projects, ProjectConflict
from workspace_server.editor_files import create_model
from workspace_server.reviews import Reviews


class DiskReviews(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        settings = WorkspaceSettings(self.root, self.root/'jobs.sqlite3', agent_cwd=self.root)
        self.projects = Projects(settings)
        self.reviews = Reviews(settings,self.projects)
        self.key = self.projects.open('demo',True)['id']
        for path in ['a.py','b.py']:
            self.projects.write(self.key,path,'old')
        self.reviews.watch(self.key)
        for path in ['a.py','b.py']:
            self.projects.write(self.key,path,'new',self.projects.read(self.key,path)['revision'])
        self.rows=self.reviews.watch(self.key)

    def test_decide_and_restore(self):
        a,b=self.rows
        self.reviews.apply([dict(a,decision='accept'),dict(b,decision='reject')])
        rows=self.reviews.watch(self.key,detail=b['id'])
        self.assertEqual(self.reviews.read(a['id'])['source'],'new')
        self.assertEqual(self.reviews.read(b['id'])['source'],'old')
        self.assertTrue(all(r['base']==r['revision'] for r in rows))
        self.assertEqual(len(rows[1]['versions']),2)
        self.reviews.apply([dict(rows[1],restore=b['revision'])])
        self.assertEqual(self.reviews.read(b['id'])['source'],'new')
        with self.assertRaises(ProjectConflict):
            self.reviews.apply([dict(b,decision='reject')])

    def test_stale_batch_does_not_overwrite_first(self):
        a,b=self.rows
        self.projects.write(self.key,b['path'],'third',b['revision'])
        with self.assertRaises(ProjectConflict):
            self.reviews.apply([dict(a,decision='reject'),dict(b,decision='reject')])
        self.assertEqual(self.reviews.read(a['id'])['source'],'new')
        self.assertEqual(self.reviews.read(b['id'])['source'],'third')

    def test_failed_write_rolls_back_prior_file(self):
        a,b=self.rows
        write=self.reviews.write
        def fail(item,source):
            if item['id']==b['id']: raise OSError('interrupted')
            return write(item,source)
        with patch.object(self.reviews,'write',fail), self.assertRaises(OSError):
            self.reviews.apply([dict(a,source='mixed'),dict(b,decision='reject')])
        self.assertEqual(self.reviews.read(a['id'])['source'],'new')

    def test_shared_model_partial_selection(self):
        model=create_model(self.root,'a\nb\n','python')
        self.reviews.watch(model=model['id'])
        path=self.root/model['path']
        path.write_text('A\nB\n')
        row=self.reviews.watch(model=model['id'])[0]
        self.reviews.apply([dict(row,source='A\nb\n')])
        self.assertEqual(path.read_text(),'A\nb\n')
        with self.assertRaises(ValueError):
            self.reviews.watch(model='../a.py')
